-- Banco próprio do app de validação (VALIDACAO_DATABASE_URL).
-- O banco da Nova Escala (DATABASE_URL) é usado só para conferir o login.
create schema if not exists validacao;

create table if not exists validacao.jornadas (
  id uuid primary key default gen_random_uuid(),
  nome text not null,
  descricao text not null,
  passos jsonb not null,
  criado_por text not null,
  atualizado_por text not null,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);

-- (O nome único passou a valer por workspace: índice no fim do arquivo.)
drop index if exists validacao.jornadas_nome_key;

-- Bloqueio de força bruta no login (por e-mail).
create table if not exists validacao.login_falhas (
  email text primary key,
  tentativas integer not null,
  desde timestamptz not null
);

-- Bateria de validação: um grupo de validações identificado pelo número da GML.
create table if not exists validacao.baterias (
  id uuid primary key default gen_random_uuid(),
  gml text not null,
  criado_por text not null,
  criado_em timestamptz not null default now()
);

-- Link da pasta no SharePoint, informado depois do upload. Ao salvar, PDFs e prints são apagados.
alter table validacao.baterias add column if not exists link_pasta text;
alter table validacao.baterias add column if not exists finalizada_em timestamptz;
alter table validacao.baterias add column if not exists finalizada_por text;

-- Uma validação de jornada dentro de uma bateria. Sem linha = pendente.
create table if not exists validacao.execucoes (
  id uuid primary key default gen_random_uuid(),
  bateria_id uuid not null references validacao.baterias(id) on delete cascade,
  jornada_id uuid references validacao.jornadas(id) on delete set null,
  jornada_nome text not null,
  status text not null,
  responsavel_email text not null,
  responsavel_nome text,
  iniciado_em timestamptz not null default now(),
  concluido_em timestamptz,
  progresso jsonb,
  pdf bytea,
  unique (bateria_id, jornada_id)
);

-- Excluir uma jornada não apaga o histórico: a validação guarda jornada_nome e fica sem jornada_id.
-- (Bancos criados antes tinham "not null" + "on delete restrict"; estas linhas atualizam.)
alter table validacao.execucoes alter column jornada_id drop not null;
alter table validacao.execucoes drop constraint if exists execucoes_jornada_id_fkey;
alter table validacao.execucoes add constraint execucoes_jornada_id_fkey
  foreign key (jornada_id) references validacao.jornadas(id) on delete set null;

-- sem_alteracao: jornada não afetada pela GML; conta como resolvida e não gera PDF.
alter table validacao.execucoes drop constraint if exists execucoes_status_check;
alter table validacao.execucoes add constraint execucoes_status_check
  check (status in ('em_validacao', 'concluida', 'sem_alteracao'));

-- Prints da validação. Ficam até o link da pasta ser salvo na bateria
-- (ou somem ao liberar a validação, por cascade).
-- Um passo pode ter vários prints, na ordem em que foram enviados (atualizado_em).
create table if not exists validacao.execucao_prints (
  id uuid primary key default gen_random_uuid(),
  execucao_id uuid not null references validacao.execucoes(id) on delete cascade,
  passo_id text not null,
  imagem bytea not null,
  tipo text not null,
  atualizado_em timestamptz not null default now()
);

-- Jornada extraordinária: sem passo a passo fixo; quem valida monta a sequência de
-- textos e prints (blocos) na ordem que precisar.
alter table validacao.jornadas add column if not exists extraordinaria boolean not null default false;

-- Rascunho dos blocos da jornada extraordinária: [{ id, tipo: 'texto' | 'print', titulo, texto }].
-- O print de cada bloco fica em execucao_prints com passo_id = id do bloco.
alter table validacao.execucoes add column if not exists blocos jsonb;

-- Workspaces Solar e TV: cada um com suas jornadas e baterias. O que já existia fica em Solar.
alter table validacao.jornadas add column if not exists workspace text not null default 'solar';
alter table validacao.baterias add column if not exists workspace text not null default 'solar';
alter table validacao.jornadas drop constraint if exists jornadas_workspace_check;
alter table validacao.jornadas add constraint jornadas_workspace_check check (workspace in ('solar', 'tv'));
alter table validacao.baterias drop constraint if exists baterias_workspace_check;
alter table validacao.baterias add constraint baterias_workspace_check check (workspace in ('solar', 'tv'));
create unique index if not exists jornadas_workspace_nome_key on validacao.jornadas (workspace, lower(nome));

-- Vários prints por passo: bancos criados antes tinham chave (execucao_id, passo_id).
-- Ganha um id próprio como chave; só troca a chave uma vez.
alter table validacao.execucao_prints add column if not exists id uuid not null default gen_random_uuid();
do $$
begin
  if not exists (
    select 1 from information_schema.key_column_usage
    where table_schema = 'validacao' and table_name = 'execucao_prints'
      and constraint_name = 'execucao_prints_pkey' and column_name = 'id'
  ) then
    alter table validacao.execucao_prints drop constraint if exists execucao_prints_pkey;
    alter table validacao.execucao_prints add constraint execucao_prints_pkey primary key (id);
  end if;
end $$;
create index if not exists execucao_prints_passo_idx on validacao.execucao_prints (execucao_id, passo_id);

-- Passos marcados como "não concluídos" na validação, com o motivo: { passoId: motivo }.
-- O comentário entra no lugar do print e libera o passo sem validar.
alter table validacao.execucoes add column if not exists nao_concluidos jsonb;
