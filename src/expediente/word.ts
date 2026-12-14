// Expediente completo en un archivo de Word (.docx), hecho por la propia app (sin internet ni programas extra).
// Un .docx es un .zip con unos archivos XML; aquí se arma lo mínimo que Word, Pages y Google Docs abren.

import { alertasTendencia, evaluarConsulta } from '../crecimiento/consulta';
import { interpretarIndicador, percentilesPesoTalla, resumenNutricional, sustento } from '../crecimiento/interpretacion';
import { calcularEdad, deDate, leerFechaISO, textoEdad } from '../domain/fechas';
import type { Consulta, HistoriaClinica, NotaAclaratoria, Paciente } from '../domain/types';

// ---------------------------------------------------------------------------
// ZIP sin compresión (método "store"), suficiente para un .docx
// ---------------------------------------------------------------------------

const TABLA_CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(datos: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < datos.length; i++) c = TABLA_CRC[(c ^ datos[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const utf8 = (t: string) => new TextEncoder().encode(t);

export function crearZip(archivos: { nombre: string; datos: Uint8Array }[], fecha = new Date()): Uint8Array {
  const hora = (fecha.getHours() << 11) | (fecha.getMinutes() << 5) | Math.floor(fecha.getSeconds() / 2);
  const dia = ((Math.max(1980, fecha.getFullYear()) - 1980) << 9) | ((fecha.getMonth() + 1) << 5) | fecha.getDate();
  const partes: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let desplazamiento = 0;
  for (const a of archivos) {
    const nombre = utf8(a.nombre);
    const crc = crc32(a.datos);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true); // nombres en UTF-8
    local.setUint16(8, 0, true); // sin compresión
    local.setUint16(10, hora, true);
    local.setUint16(12, dia, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, a.datos.length, true);
    local.setUint32(22, a.datos.length, true);
    local.setUint16(26, nombre.length, true);
    local.setUint16(28, 0, true);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true);
    c.setUint16(4, 20, true);
    c.setUint16(6, 20, true);
    c.setUint16(8, 0x0800, true);
    c.setUint16(10, 0, true);
    c.setUint16(12, hora, true);
    c.setUint16(14, dia, true);
    c.setUint32(16, crc, true);
    c.setUint32(20, a.datos.length, true);
    c.setUint32(24, a.datos.length, true);
    c.setUint16(28, nombre.length, true);
    c.setUint32(42, desplazamiento, true);
    partes.push(new Uint8Array(local.buffer), nombre, a.datos);
    central.push(new Uint8Array(c.buffer), nombre);
    desplazamiento += 30 + nombre.length + a.datos.length;
  }
  const largoCentral = central.reduce((s, p) => s + p.length, 0);
  const fin = new DataView(new ArrayBuffer(22));
  fin.setUint32(0, 0x06054b50, true);
  fin.setUint16(8, archivos.length, true);
  fin.setUint16(10, archivos.length, true);
  fin.setUint32(12, largoCentral, true);
  fin.setUint32(16, desplazamiento, true);
  const todo = [...partes, ...central, new Uint8Array(fin.buffer)];
  const r = new Uint8Array(todo.reduce((s, p) => s + p.length, 0));
  let o = 0;
  for (const p of todo) {
    r.set(p, o);
    o += p.length;
  }
  return r;
}

// ---------------------------------------------------------------------------
// Documento de Word
// ---------------------------------------------------------------------------

function xml(t: string): string {
  return t
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

interface Trozo {
  t: string;
  negrita?: boolean;
  cursiva?: boolean;
  color?: string; // RRGGBB
}

type Bloque =
  | { tipo: 'titulo'; texto: string }
  | { tipo: 'subtitulo'; texto: string }
  | { tipo: 'encabezado'; texto: string }
  | { tipo: 'parrafo'; trozos: Trozo[]; sangria?: boolean; pequeno?: boolean }
  | { tipo: 'linea' };

function run(tr: Trozo, tam?: number): string {
  const props = [
    tr.negrita ? '<w:b/>' : '',
    tr.cursiva ? '<w:i/>' : '',
    tr.color ? `<w:color w:val="${tr.color}"/>` : '',
    tam ? `<w:sz w:val="${tam}"/><w:szCs w:val="${tam}"/>` : '',
  ].join('');
  // Los saltos de línea dentro del texto se respetan.
  const lineas = tr.t.replace(/\r/g, '').split('\n');
  const cuerpo = lineas.map((l, i) => `${i > 0 ? '<w:br/>' : ''}<w:t xml:space="preserve">${xml(l)}</w:t>`).join('');
  return `<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ''}${cuerpo}</w:r>`;
}

function bloqueXml(b: Bloque): string {
  switch (b.tipo) {
    case 'titulo':
      return `<w:p><w:pPr><w:spacing w:after="60"/></w:pPr>${run({ t: b.texto, negrita: true, color: '1F5F66' }, 36)}</w:p>`;
    case 'subtitulo':
      return `<w:p><w:pPr><w:spacing w:after="200"/></w:pPr>${run({ t: b.texto, color: '555555' }, 22)}</w:p>`;
    case 'encabezado':
      return `<w:p><w:pPr><w:keepNext/><w:spacing w:before="280" w:after="80"/><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="1F5F66"/></w:pBdr></w:pPr>${run({ t: b.texto, negrita: true, color: '1F5F66' }, 26)}</w:p>`;
    case 'linea':
      return '<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="4" w:space="1" w:color="BBBBBB"/></w:pBdr></w:pPr></w:p>';
    case 'parrafo':
      return `<w:p><w:pPr><w:spacing w:after="60"/>${b.sangria ? '<w:ind w:left="360"/>' : ''}</w:pPr>${b.trozos.map((t) => run(t, b.pequeno ? 18 : undefined)).join('')}</w:p>`;
  }
}

export function documentoWord(bloques: Bloque[], titulo: string): Uint8Array {
  const cuerpo = bloques.map(bloqueXml).join('');
  const documento = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${cuerpo}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="567" w:footer="567" w:gutter="0"/></w:sectPr></w:body></w:document>`;
  const estilos = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Calibri" w:cs="Calibri"/><w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="es-HN"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="80" w:line="264" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults></w:styles>`;
  const ahora = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  const propiedades = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${xml(titulo)}</dc:title><dc:creator>PediaControl Pro</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${ahora}</dcterms:created></cp:coreProperties>`;
  return crearZip([
    {
      nombre: '[Content_Types].xml',
      datos: utf8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`),
    },
    {
      nombre: '_rels/.rels',
      datos: utf8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`),
    },
    {
      nombre: 'word/_rels/document.xml.rels',
      datos: utf8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`),
    },
    { nombre: 'word/document.xml', datos: utf8(documento) },
    { nombre: 'word/styles.xml', datos: utf8(estilos) },
    { nombre: 'docProps/core.xml', datos: utf8(propiedades) },
  ]);
}

// ---------------------------------------------------------------------------
// Contenido del expediente
// ---------------------------------------------------------------------------

export interface DatosExpediente {
  paciente: Paciente;
  historia: HistoriaClinica | null;
  /** De la más antigua a la más reciente. */
  visitas: Consulta[];
  notas: Map<string, NotaAclaratoria[]>;
  /** Por visita; la clave '' son recetas hechas sin visita. */
  recetas: Map<string, { fecha: string; indicaciones: string[]; pesoKg: number | null }[]>;
}

const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const dos = (n: number) => String(n).padStart(2, '0');

function fechaCorta(f: { anio: number; mes: number; dia: number } | null): string {
  return f ? `${dos(f.dia)}/${dos(f.mes)}/${f.anio}` : '—';
}

export function fechaHoraVisita(iso: string): string {
  const d = new Date(iso);
  const h = d.getHours() % 12 === 0 ? 12 : d.getHours() % 12;
  return `${DIAS[d.getDay()]} ${dos(d.getDate())}/${dos(d.getMonth() + 1)}/${d.getFullYear()} · ${h}:${dos(d.getMinutes())} ${d.getHours() < 12 ? 'a. m.' : 'p. m.'}`;
}

const COLOR_NIVEL = { normal: '1E7B34', vigilar: '8A6100', alerta: 'A14A00', grave: 'B3261E' } as const;

const num = (n: number) => String(Math.round(n * 100) / 100);

function campo(etiqueta: string, valor: string | null | undefined, sangria = false): Bloque | null {
  if (!valor || !String(valor).trim()) return null;
  return { tipo: 'parrafo', sangria, trozos: [{ t: `${etiqueta}: `, negrita: true }, { t: String(valor).trim() }] };
}

/** Todos los bloques del expediente (datos, antecedentes, cada visita con su receta, notas y control). */
export function bloquesExpediente(d: DatosExpediente, generado = new Date()): Bloque[] {
  const p = d.paciente;
  const nac = leerFechaISO(p.fechaNacimiento);
  const edad = nac ? textoEdad(calcularEdad(nac, deDate(generado))) : '—';
  const b: (Bloque | null)[] = [];
  b.push({ tipo: 'titulo', texto: `${p.nombres} ${p.apellidos}`.trim() });
  b.push({ tipo: 'subtitulo', texto: `Expediente ${p.numeroExpediente || '—'} · Generado el ${fechaHoraVisita(generado.toISOString())}` });

  b.push({ tipo: 'encabezado', texto: 'Datos del paciente' });
  b.push(campo('Fecha de nacimiento', `${fechaCorta(nac)} (${edad})`));
  b.push(campo('Sexo', p.sexo === 'F' ? 'Femenino' : 'Masculino'));
  if (p.semanasGestacion != null) b.push(campo('Edad gestacional al nacer', `${p.semanasGestacion} semanas`));
  if (p.sindromeDown) b.push(campo('Síndrome de Down', 'Sí'));
  b.push(campo('Responsable', [p.responsableNombre, p.responsableParentesco && `(${p.responsableParentesco})`].filter(Boolean).join(' ')));
  b.push(campo('Teléfono', [p.telefonoPrincipal, p.telefonoSecundario].filter((x) => x && x.trim()).join(' / ')));
  if (p.whatsapp && p.whatsapp !== p.telefonoPrincipal) b.push(campo('WhatsApp', p.whatsapp));
  b.push(campo('Correo', p.correo));
  b.push(campo('Dirección', p.direccion));
  b.push(campo('Contacto de emergencia', [p.emergenciaNombre, p.emergenciaTelefono].filter((x) => x && x.trim()).join(' · ')));

  const h = d.historia;
  if (h) {
    const ant = [
      campo('Personales', h.antecedentesPersonales),
      campo('Familiares', h.antecedentesFamiliares),
      campo('Perinatales', h.antecedentesPerinatales),
      campo('Quirúrgicos', h.antecedentesQuirurgicos),
      campo('Alergias', h.alergias),
      campo('Medicamentos actuales', h.medicamentosActuales),
      campo('Vacunas', h.vacunas),
      campo('Hospitalizaciones', h.hospitalizaciones),
      campo('Diagnósticos previos', h.diagnosticosPrevios),
    ].filter(Boolean);
    if (ant.length) {
      b.push({ tipo: 'encabezado', texto: 'Antecedentes' });
      b.push(...ant);
    }
  }

  b.push({ tipo: 'encabezado', texto: `Visitas (${d.visitas.length})` });
  if (d.visitas.length === 0) b.push({ tipo: 'parrafo', trozos: [{ t: 'Sin visitas registradas.', cursiva: true }] });
  let anterior: Consulta | null = null;
  d.visitas.forEach((v, i) => {
    if (i > 0) b.push({ tipo: 'linea' });
    b.push({ tipo: 'parrafo', trozos: [{ t: `${i + 1}. ${fechaHoraVisita(v.fechaHora)}`, negrita: true, color: '1F5F66' }] });
    const medidas = [
      v.pesoKg != null ? `Peso ${num(v.pesoKg)} kg` : null,
      v.tallaCm != null ? `Talla ${num(v.tallaCm)} cm` : null,
      v.pesoKg != null && v.tallaCm != null ? `IMC ${(v.pesoKg / (v.tallaCm / 100) ** 2).toFixed(1)}` : null,
      v.perimetroCefalicoCm != null ? `PC ${num(v.perimetroCefalicoCm)} cm` : null,
    ].filter(Boolean);
    if (medidas.length) b.push({ tipo: 'parrafo', trozos: [{ t: medidas.join(' · ') }] });
    const signos = [
      v.temperaturaC != null ? `T ${num(v.temperaturaC)} °C` : null,
      v.frecuenciaCardiaca != null ? `FC ${v.frecuenciaCardiaca} lpm` : null,
      v.frecuenciaRespiratoria != null ? `FR ${v.frecuenciaRespiratoria} rpm` : null,
      v.saturacionO2 != null ? `SatO2 ${v.saturacionO2} %` : null,
      v.presionSistolica != null && v.presionDiastolica != null ? `PA ${v.presionSistolica}/${v.presionDiastolica} mmHg` : null,
    ].filter(Boolean);
    if (signos.length) b.push({ tipo: 'parrafo', trozos: [{ t: signos.join(' · ') }] });

    // Diagnóstico nutricional (OMS), como en la app.
    const ev = evaluarConsulta(p, v);
    if (ev) {
      const lineas = resumenNutricional(ev);
      const pc = ev.indicadores.find((r) => r.indicador === 'pcEdad' && r.z != null);
      const ipc = pc ? interpretarIndicador(pc) : null;
      if (pc && ipc) lineas.push({ ...ipc, sustento: sustento(pc) });
      for (const l of lineas)
        b.push({ tipo: 'parrafo', sangria: true, trozos: [{ t: l.texto, negrita: true, color: COLOR_NIVEL[l.nivel] }, { t: ` — ${l.sustento}`, color: '555555' }] });
      const pct = percentilesPesoTalla(ev);
      if (pct.length) b.push({ tipo: 'parrafo', sangria: true, trozos: [{ t: pct.map((x) => `${x.etiqueta}: ${x.texto}`).join('  ·  ') }] });
      if (anterior)
        for (const a of alertasTendencia(evaluarConsulta(p, anterior), ev))
          b.push({ tipo: 'parrafo', sangria: true, trozos: [{ t: `⚠ ${a.mensaje}`, negrita: true, color: COLOR_NIVEL.grave }] });
      anterior = v;
    }

    b.push(campo('Motivo', v.motivo));
    b.push(campo('Enfermedad actual', v.enfermedadActual));
    b.push(campo('Síntomas', v.sintomas));
    b.push(campo('Exploración física', v.exploracionFisica));
    b.push(campo('Diagnósticos', v.diagnosticos));
    b.push(campo('Estudios solicitados', v.estudiosSolicitados));
    b.push(campo('Tratamiento', v.tratamiento));
    b.push(campo('Indicaciones', v.indicaciones));
    if (v.texto.trim()) b.push({ tipo: 'parrafo', trozos: [{ t: v.texto.trim() }] });
    if (v.actualizadoEn) b.push({ tipo: 'parrafo', pequeno: true, trozos: [{ t: 'Corregida el mismo día.', cursiva: true, color: '777777' }] });

    for (const r of d.recetas.get(v.id) ?? []) {
      b.push({ tipo: 'parrafo', trozos: [{ t: `℞ Receta${r.pesoKg != null ? ` (peso ${num(r.pesoKg)} kg)` : ''}`, negrita: true }] });
      r.indicaciones.forEach((t, k) => b.push({ tipo: 'parrafo', sangria: true, trozos: [{ t: `${k + 1}. ${t}` }] }));
    }
    for (const n of d.notas.get(v.id) ?? [])
      b.push({ tipo: 'parrafo', trozos: [{ t: `Nota aclaratoria (${fechaHoraVisita(n.creadoEn)}): `, negrita: true }, { t: n.texto }] });
    if (v.fechaSeguimiento) {
      const f = leerFechaISO(v.fechaSeguimiento);
      b.push({ tipo: 'parrafo', trozos: [{ t: 'Cita de control: ', negrita: true }, { t: f ? `${DIAS[new Date(f.anio, f.mes - 1, f.dia).getDay()]} ${fechaCorta(f)}` : v.fechaSeguimiento }] });
    }
  });

  const sueltas = d.recetas.get('') ?? [];
  if (sueltas.length) {
    b.push({ tipo: 'encabezado', texto: 'Otras recetas' });
    for (const r of sueltas) {
      b.push({ tipo: 'parrafo', trozos: [{ t: `℞ ${fechaHoraVisita(r.fecha)}${r.pesoKg != null ? ` (peso ${num(r.pesoKg)} kg)` : ''}`, negrita: true }] });
      r.indicaciones.forEach((t, k) => b.push({ tipo: 'parrafo', sangria: true, trozos: [{ t: `${k + 1}. ${t}` }] }));
    }
  }

  b.push({ tipo: 'linea' });
  b.push({
    tipo: 'parrafo',
    pequeno: true,
    trozos: [{ t: 'Documento con información clínica confidencial, generado con PediaControl Pro. Guárdelo en un lugar seguro y compártalo solo con quien corresponda.', cursiva: true, color: '777777' }],
  });
  return b.filter((x): x is Bloque => x !== null);
}

export function nombreArchivoExpediente(p: Paciente, fecha = new Date()): string {
  const limpio = `${p.apellidos} ${p.nombres}`.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9 ]/g, '').trim().replace(/\s+/g, '_');
  return `Expediente_${limpio || 'paciente'}_${fecha.getFullYear()}-${dos(fecha.getMonth() + 1)}-${dos(fecha.getDate())}.docx`;
}

export function expedienteWord(d: DatosExpediente, generado = new Date()): Uint8Array {
  return documentoWord(bloquesExpediente(d, generado), `Expediente de ${d.paciente.nombres} ${d.paciente.apellidos}`);
}
