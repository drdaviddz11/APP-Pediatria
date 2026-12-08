// "Escribirle en 3 días": pacientes a quienes el médico quiere escribirles para saber cómo siguen después de la consulta.
// Es una lista aparte de los controles. Se guarda en la tabla por_escribir (una fila por visita).

import type { SQLiteDatabase } from 'expo-sqlite';
import { ahoraISO } from './util';

export const DIAS_PARA_ESCRIBIR = 3;

export interface PorEscribir {
  consultaId: string;
  pacienteId: string;
  /** Día en que toca escribirle (AAAA-MM-DD). */
  fecha: string;
  activo: boolean;
  escritoEn: string | null;
}

export interface PorEscribirConPaciente extends PorEscribir {
  nombres: string;
  apellidos: string;
  numeroExpediente: string;
  fechaNacimiento: string;
  telefonoPrincipal: string;
  whatsapp: string | null;
  consentimientoWhatsapp: boolean;
  /** Fecha y hora de la visita. */
  fechaVisita: string;
}

interface Fila {
  consulta_id: string;
  paciente_id: string;
  fecha: string;
  activo: number;
  escrito_en: string | null;
}

const aPorEscribir = (f: Fila): PorEscribir => ({
  consultaId: f.consulta_id,
  pacienteId: f.paciente_id,
  fecha: f.fecha,
  activo: f.activo === 1,
  escritoEn: f.escrito_en,
});

/** Pone o quita "escribirle en 3 días" de una visita. `fecha` = día en que toca escribirle. */
export async function marcarParaEscribir(db: SQLiteDatabase, consultaId: string, pacienteId: string, fecha: string, si: boolean): Promise<void> {
  const ahora = ahoraISO();
  await db.runAsync(
    `INSERT INTO por_escribir (consulta_id, paciente_id, fecha, activo, escrito_en, creado_en, actualizado_en)
     VALUES (?, ?, ?, ?, NULL, ?, ?)
     ON CONFLICT (consulta_id) DO UPDATE SET activo = excluded.activo, fecha = excluded.fecha, actualizado_en = excluded.actualizado_en`,
    consultaId,
    pacienteId,
    fecha,
    si ? 1 : 0,
    ahora,
    ahora,
  );
}

/** Ya se le escribió (o se le llamó): sale de la lista. `deshacer` lo vuelve a poner. */
export async function marcarEscrito(db: SQLiteDatabase, consultaId: string, deshacer = false): Promise<void> {
  const ahora = ahoraISO();
  await db.runAsync('UPDATE por_escribir SET escrito_en = ?, actualizado_en = ? WHERE consulta_id = ?', deshacer ? null : ahora, ahora, consultaId);
}

/** Estado de "escribirle" de las visitas de un paciente (por id de visita). */
export async function porEscribirDePaciente(db: SQLiteDatabase, pacienteId: string): Promise<Map<string, PorEscribir>> {
  const filas = await db.getAllAsync<Fila>('SELECT consulta_id, paciente_id, fecha, activo, escrito_en FROM por_escribir WHERE paciente_id = ?', pacienteId);
  return new Map(filas.map((f) => [f.consulta_id, aPorEscribir(f)]));
}

/** A quiénes toca escribirles hoy o ya les tocaba (pendientes), y a quiénes les tocará en los próximos días. */
export async function listaPorEscribir(
  db: SQLiteDatabase,
  hoy: string,
): Promise<{ pendientes: PorEscribirConPaciente[]; proximos: number; lista: { pendientes: PorEscribirConPaciente[]; proximos: PorEscribirConPaciente[] } }> {
  const filas = await db.getAllAsync<
    Fila & {
      nombres: string;
      apellidos: string;
      numero_expediente: string;
      fecha_nacimiento: string;
      telefono_principal: string;
      whatsapp: string | null;
      consentimiento_whatsapp: number;
      fecha_hora: string;
    }
  >(
    `SELECT e.consulta_id, e.paciente_id, e.fecha, e.activo, e.escrito_en,
            p.nombres, p.apellidos, p.numero_expediente, p.fecha_nacimiento, p.telefono_principal, p.whatsapp,
            p.consentimiento_whatsapp, c.fecha_hora
     FROM por_escribir e
     JOIN pacientes p ON p.id = e.paciente_id
     JOIN consultas c ON c.id = e.consulta_id
     WHERE e.activo = 1 AND e.escrito_en IS NULL
     ORDER BY e.fecha, p.apellidos, p.nombres`,
  );
  const todos = filas.map((f) => ({
      ...aPorEscribir(f),
      nombres: f.nombres,
      apellidos: f.apellidos,
      numeroExpediente: f.numero_expediente,
      fechaNacimiento: f.fecha_nacimiento,
      telefonoPrincipal: f.telefono_principal,
      whatsapp: f.whatsapp,
      consentimientoWhatsapp: f.consentimiento_whatsapp === 1,
      fechaVisita: f.fecha_hora,
    }));
  const pendientes = todos.filter((f) => f.fecha <= hoy);
  const proximos = todos.filter((f) => f.fecha > hoy);
  return { pendientes, proximos: proximos.length, lista: { pendientes, proximos } };
}
