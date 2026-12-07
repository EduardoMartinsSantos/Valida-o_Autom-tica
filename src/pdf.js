import { jsPDF } from 'jspdf'

const PAGE_W = 210
const PAGE_H = 297
const MARGIN = 15
const CONTENT_W = PAGE_W - 2 * MARGIN
// Largura máxima dos prints no PDF: mantém o arquivo abaixo do limite de envio (~3 MB).
const MAX_IMG_PX = 1600

// Nome de arquivo válido no Windows/SharePoint.
export function nomeArquivoPdf(jornadaNome, gml, data) {
  // sv-SE formata como "2026-10-22 14:05".
  const carimbo = new Date(data).toLocaleString('sv-SE').slice(0, 16).replace(':', 'h')
  return `Validacao - GML ${gml} - ${jornadaNome} - ${carimbo}.pdf`.replace(/[\\/:*?"<>|]/g, '-')
}

// Desenha a imagem num canvas branco, reduzida até MAX_IMG_PX de largura.
async function desenhar(blob) {
  const bitmap = await createImageBitmap(blob)
  const escala = Math.min(1, MAX_IMG_PX / bitmap.width)
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(bitmap.width * escala)
  canvas.height = Math.round(bitmap.height * escala)
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  return canvas
}

// Print comprimido (JPEG) para salvar no servidor; o mesmo tamanho usado no PDF.
export async function comprimirImagem(blob) {
  const canvas = await desenhar(blob)
  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Falha ao comprimir a imagem.'))), 'image/jpeg', 0.8)
  })
}

// JPEG: o jsPDF aceita e o PDF fica bem menor que com PNG.
async function paraJpeg(blob) {
  const canvas = await desenhar(blob)
  return { data: canvas.toDataURL('image/jpeg', 0.8), width: canvas.width, height: canvas.height }
}

// itens, em ordem: { tipo: 'print', titulo?, blob } ou { tipo: 'texto', titulo, texto }.
export async function gerarPdfValidacao({ jornada, itens, usuario, data, gml }) {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' })
  let y = MARGIN

  doc.setFont('helvetica', 'bold')
  doc.setFontSize(18)
  const titulo = doc.splitTextToSize(`Validação - ${jornada.nome}`, CONTENT_W)
  doc.text(titulo, MARGIN, y + 6)
  y += titulo.length * 8 + 4

  doc.setFont('helvetica', 'normal')
  doc.setFontSize(11)
  doc.text(`GML: ${gml}`, MARGIN, y)
  doc.text(`Validado por: ${usuario.name ?? usuario.email}`, MARGIN, y + 6)
  doc.text(`Data: ${data.toLocaleString('pt-BR')}`, MARGIN, y + 12)
  y += 22

  for (const item of itens) {
    if (item.tipo === 'texto') {
      // Título + descrição livre: quebra em linhas e continua na próxima página quando preciso.
      doc.setFont('helvetica', 'bold')
      doc.setFontSize(13)
      const linhasTitulo = doc.splitTextToSize(item.titulo, CONTENT_W)
      // Título não fica sozinho no pé da página: leva junto ao menos uma linha da descrição.
      if (y + linhasTitulo.length * 6 + 8 > PAGE_H - MARGIN) {
        doc.addPage()
        y = MARGIN
      }
      doc.text(linhasTitulo, MARGIN, y + 5)
      y += linhasTitulo.length * 6 + 3

      doc.setFont('helvetica', 'normal')
      doc.setFontSize(11)
      for (const linha of item.texto ? doc.splitTextToSize(item.texto, CONTENT_W) : []) {
        if (y + 5 > PAGE_H - MARGIN) {
          doc.addPage()
          y = MARGIN
        }
        doc.text(linha, MARGIN, y + 4)
        y += 5
      }
      y += 6
      continue
    }

    const img = await paraJpeg(item.blob)
    const maxH = PAGE_H - 2 * MARGIN - 14
    let w = CONTENT_W
    let h = (img.height * w) / img.width
    if (h > maxH) {
      h = maxH
      w = (img.width * h) / img.height
    }

    doc.setFont('helvetica', 'bold')
    doc.setFontSize(13)
    const linhas = item.titulo ? doc.splitTextToSize(item.titulo, CONTENT_W) : []
    const alturaTitulo = linhas.length ? linhas.length * 6 + 3 : 0
    if (y + alturaTitulo + h > PAGE_H - MARGIN) {
      doc.addPage()
      y = MARGIN
    }
    if (linhas.length) doc.text(linhas, MARGIN, y + 5)
    y += alturaTitulo
    doc.addImage(img.data, 'JPEG', MARGIN, y, w, h)
    y += h + 10
  }

  return doc.output('blob')
}
