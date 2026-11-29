// Junta todo el expediente de un paciente y lo convierte en un archivo de Word.

import type { SQLiteDatabase } from 'expo-sqlite';
import type { NotaAclaratoria } from '../domain/types';
import { expedienteWord, nombreArchivoExpediente } from '../expediente/word';
import { listarConsultas, listarNotas } from './consultas';
import { obtenerHistoria, obtenerPaciente } from './pacientes';
import { recetasDePaciente } from './recetas';
import { registrarBitacora } from './util';

export async function generarExpedienteWord(db: SQLiteDatabase, pacienteId: string): Promise<{ nombre: string; datos: Uint8Array }> {
  const paciente = await obtenerPaciente(db, pacienteId);
  if (!paciente) throw new Error('El paciente no existe.');
  const [historia, consultas, recetas] = await Promise.all([
    obtenerHistoria(db, pacienteId).catch(() => null),
    listarConsultas(db, pacienteId),
    recetasDePaciente(db, pacienteId, 100_000),
  ]);
  const visitas = [...consultas].reverse(); // de la más antigua a la más reciente
  const notas = new Map<string, NotaAclaratoria[]>();
  for (const v of visitas) {
    const n = await listarNotas(db, v.id);
    if (n.length) notas.set(v.id, n);
  }
  const porVisita = new Map<string, { fecha: string; indicaciones: string[]; pesoKg: number | null }[]>();
  const ids = new Set(visitas.map((v) => v.id));
  for (const r of [...recetas].reverse()) {
    // Las recetas hechas sin visita van al final, en "Otras recetas" (clave vacía).
    const clave = r.consultaId && ids.has(r.consultaId) ? r.consultaId : '';
    porVisita.set(clave, [...(porVisita.get(clave) ?? []), { fecha: r.fecha, indicaciones: r.indicaciones, pesoKg: r.pesoKg }]);
  }
  const ahora = new Date();
  const datos = expedienteWord({ paciente, historia, visitas, notas, recetas: porVisita }, ahora);
  // Queda registro de que se sacó una copia del expediente.
  await registrarBitacora(db, 'exportacion_word', pacienteId, 'crear');
  return { nombre: nombreArchivoExpediente(paciente, ahora), datos };
}
