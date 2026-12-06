import {strFromU8, strToU8, unzipSync, zipSync} from './fflate.js';

const columns = {
  students:['id','name','uid','educationLevel','classYear','department','section'],
  teachers:['id','name','uid'],
  departments:['id','name'],
  courseDefinitions:['id','name'],
  offerings:['id','name','courseCode','year','term'],
  assets:['id','name','uid','categoryId','condition'],
};
const thai = {
  id:'รหัส',name:'ชื่อ',uid:'รหัสบัตร RFID',educationLevel:'ระดับการศึกษา',classYear:'ชั้นปี',
  department:'แผนก',section:'กลุ่มเรียน/ห้อง',courseCode:'รหัสวิชา',year:'ปีการศึกษา',
  term:'ภาคเรียน',categoryId:'รหัสหมวด',condition:'สภาพ',
};
const archiveLimit = 2 * 1024 * 1024;
const xmlLimit = 4 * 1024 * 1024;
const spreadsheet = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const documentLinks = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const packageLinks = 'http://schemas.openxmlformats.org/package/2006/relationships';
const content = 'http://schemas.openxmlformats.org/package/2006/content-types';
const parts = {
  '[Content_Types].xml': `<Types xmlns="${content}"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`,
  '_rels/.rels': `<Relationships xmlns="${packageLinks}"><Relationship Id="rId1" Type="${documentLinks}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
  'xl/workbook.xml': `<workbook xmlns="${spreadsheet}" xmlns:r="${documentLinks}"><sheets><sheet name="Campus RFID" sheetId="1" r:id="rId1"/></sheets></workbook>`,
  'xl/_rels/workbook.xml.rels': `<Relationships xmlns="${packageLinks}"><Relationship Id="rId1" Type="${documentLinks}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
};
const escapeXml = value => String(value ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,'')
  .replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));

export function workbook(rows) {
  const xml = rows.map((row,index) => {
    const cells = row.map((value,column) => `<c r="${String.fromCharCode(65+column)}${index+1}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(value)}</t></is></c>`);
    return `<row r="${index+1}">${cells.join('')}</row>`;
  }).join('');
  const files = {...parts,'xl/worksheets/sheet1.xml':`<worksheet xmlns="${spreadsheet}"><sheetData>${xml}</sheetData></worksheet>`};
  return zipSync(Object.fromEntries(Object.entries(files).map(([name,value]) => [name,strToU8(value)])));
}

export function csv(rows) {
  const quoted = value => {
    const text = String(value ?? '');
    // Preserve untrusted spreadsheet text when the CSV is opened directly in Excel.
    const safe = /^[\s\uFEFF]*[=+@-]|^[\t\r\n]/.test(text) ? "'"+text : text;
    return '"'+safe.replaceAll('"','""')+'"';
  };
  return '\uFEFF'+rows.map(row => row.map(quoted).join(',')).join('\r\n')+'\r\n';
}

export function template(entity,language) {
  const keys = columns[entity];
  return workbook([language === 'th' ? keys.map(key => thai[key]) : keys]);
}

function parse(bytes) {
  if (!bytes || bytes.length > xmlLimit) throw new Error('INVALID_WORKBOOK');
  const text = strFromU8(bytes);
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) throw new Error('INVALID_WORKBOOK');
  const xml = new DOMParser().parseFromString(text,'application/xml');
  if (xml.querySelector('parsererror')) throw new Error('INVALID_WORKBOOK');
  return xml;
}
const elements = (root,name) => [...root.getElementsByTagNameNS('*',name)];
const textRun = source => elements(source,'t').map(value => value.textContent).join('');

export function importWorkbook(bytes, entity) {
  if (!columns[entity] || bytes.length > archiveLimit) throw new Error('INVALID_WORKBOOK');
  let inflated = 0;
  const names = new Set();
  let files;
  try {
    files = unzipSync(bytes,{filter(file) {
      if (!/^xl\/(?:workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|worksheets\/[\w.-]+\.xml)$/.test(file.name)) return false;
      inflated += file.originalSize;
      if (inflated > xmlLimit || names.size >= 16 || names.has(file.name)) throw new Error('INVALID_WORKBOOK');
      names.add(file.name);
      return true;
    }});
  } catch { throw new Error('INVALID_WORKBOOK'); }
  const sheets = elements(parse(files['xl/workbook.xml']),'sheet');
  if (sheets.length !== 1) throw new Error('INVALID_WORKBOOK');
  const link = elements(parse(files['xl/_rels/workbook.xml.rels']),'Relationship').find(rel =>
    rel.getAttribute('Id') === sheets[0].getAttributeNS(documentLinks,'id'));
  const target = link?.getAttribute('Target')?.replace(/^\/?xl\//,'');
  if (link?.getAttribute('TargetMode') === 'External' || !/^worksheets\/[\w.-]+\.xml$/.test(target ?? '')) {
    throw new Error('INVALID_WORKBOOK');
  }
  const shared = files['xl/sharedStrings.xml'] ? elements(parse(files['xl/sharedStrings.xml']),'si').map(textRun) : [];
  const rows = elements(parse(files['xl/'+target]),'row').map(row => {
    const cells = [];
    for (const cell of elements(row,'c')) {
      const at = /^([A-G])([1-9]\d*)$/.exec(cell.getAttribute('r') ?? '');
      const type = cell.getAttribute('t');
      const value = elements(cell,'v')[0]?.textContent ?? '';
      if (!value && !elements(cell,'is').length && !elements(cell,'f').length) continue;
      if (!at || at[2] !== row.getAttribute('r') || elements(cell,'f').length) throw new Error('INVALID_WORKBOOK');
      const column = at[1].charCodeAt(0)-65;
      if (cells[column] !== undefined) throw new Error('INVALID_WORKBOOK');
      if (type === 's' && /^\d+$/.test(value) && shared[Number(value)] !== undefined) cells[column] = shared[Number(value)].trim();
      else if (type === 'inlineStr') cells[column] = textRun(cell).trim();
      else if ((!type || type === 'n') && /^\d+$/.test(value) &&
          ['year','term','classYear'].includes(columns[entity][column])) cells[column] = value;
      else throw new Error('WORKBOOK_TEXT_REQUIRED');
    }
    return {at:Number(row.getAttribute('r')),cells};
  }).filter(row => row.cells.some(Boolean));
  const header = rows.shift();
  const expected = entity === 'students' && header?.cells.length === 3 ? columns.students.slice(0,3) : columns[entity];
  if (header?.at !== 1 || header.cells.length !== expected.length ||
      ![expected,expected.map(key => thai[key])].some(labels => labels.every((label,i) => header.cells[i] === label))) {
    throw new Error('INVALID_WORKBOOK_HEADERS');
  }
  if (!rows.length || rows.length > 500 || rows.some((row,index) =>
    row.at !== index+2 || row.cells.length > expected.length)) throw new Error('INVALID_WORKBOOK_ROWS');
  return rows.map(row => Object.fromEntries(expected.map((key,i) => [key,row.cells[i] ?? ''])));
}

export function download(bytes, filename, type) {
  const url = URL.createObjectURL(new Blob([bytes],{type}));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url),15000);
}

export function pdfFromImages(images, width, height) {
  const pieces = [];
  const offsets = [0];
  let size = 0;
  const push = part => {
    const bytes = typeof part === 'string' ? strToU8(part) : part;
    size += bytes.length;
    pieces.push(bytes);
  };
  function object(id, ...parts) {
    offsets[id] = size;
    push(id+' 0 obj\n');
    for (const part of parts) push(part);
    push('\nendobj\n');
  }
  push('%PDF-1.4\n');
  object(1,'<< /Type /Catalog /Pages 2 0 R >>');
  object(2,`<< /Type /Pages /Count ${images.length} /Kids [${images.map((_,i) => `${3+i*3} 0 R`).join(' ')}] >>`);
  images.forEach((image,index) => {
    const id = 3 + index*3;
    object(id,`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents ${id+2} 0 R /Resources << /XObject << /PageImage ${id+1} 0 R >> >> >>`);
    object(id+1,`<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${image.length} >>\nstream\n`,image,'\nendstream');
    const operators = 'q 595 0 0 842 0 0 cm /PageImage Do Q';
    object(id+2,`<< /Length ${operators.length} >>\nstream\n${operators}\nendstream`);
  });
  const xref = size;
  push(`xref\n0 ${offsets.length}\n0000000000 65535 f \n`);
  for (const byteOffset of offsets.slice(1)) push(String(byteOffset).padStart(10,'0')+' 00000 n \n');
  push(`trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  const pdf = new Uint8Array(size);
  let offset = 0;
  for (const piece of pieces) {pdf.set(piece,offset); offset += piece.length;}
  return pdf;
}

export async function reportPdf(title, rows) {
  await document.fonts.ready;
  const canvas = document.createElement('canvas');
  canvas.width = 1240;
  canvas.height = 1754;
  const draw = canvas.getContext('2d');
  const images = [];
  const count = 35;
  const header = rows[0] ?? [];
  const data = rows.slice(1);
  for (let at = 0; at < Math.max(1,data.length); at += count) {
    draw.fillStyle = '#fff';
    draw.fillRect(0,0,canvas.width,canvas.height);
    draw.fillStyle = '#102a25';
    draw.font = 'bold 42px Leelawadee UI, Thonburi, sans-serif';
    draw.fillText(title,52,78,1130);
    const page = [header,...data.slice(at,at+count)];
    page.forEach((row,index) => {
      const y = 128 + index*42;
      if (index === 0 || index % 2 === 0) {
        draw.fillStyle = '#edf4f0';
        draw.fillRect(52,y-25,1136,38);
      }
      draw.fillStyle = '#102a25';
      draw.font = (index === 0 ? 'bold ' : '')+'22px Leelawadee UI, Thonburi, sans-serif';
      const columnWidth = 1136 / header.length;
      row.forEach((cell,column) => draw.fillText(String(cell ?? ''),59+column*columnWidth,y,columnWidth-12));
    });
    draw.font = '20px sans-serif';
    draw.fillText(String(images.length+1),52,1687);
    const jpeg = await new Promise(resolve => canvas.toBlob(resolve,'image/jpeg',0.88));
    images.push(new Uint8Array(await jpeg.arrayBuffer()));
  }
  return pdfFromImages(images,1240,1754);
}
