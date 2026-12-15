// Estructura de la base de datos local (SQLite en el teléfono).
// Cada versión nueva se agrega al final de MIGRACIONES; nunca se modifican las anteriores.

import type { SQLiteDatabase } from 'expo-sqlite';
import { sqlTriggersCaptura, TABLAS_SYNC } from '../sincronizacion/tablas';

export const MIGRACIONES: string[] = [
  // Versión 1: expedientes, historia clínica, consultas, notas y bitácora
  `
  CREATE TABLE pacientes (
    id TEXT PRIMARY KEY NOT NULL,
    numero_expediente TEXT NOT NULL UNIQUE,
    nombres TEXT NOT NULL,
    apellidos TEXT NOT NULL,
    fecha_nacimiento TEXT NOT NULL,
    sexo TEXT NOT NULL CHECK (sexo IN ('F', 'M')),
    semanas_gestacion INTEGER,
    responsable_nombre TEXT NOT NULL DEFAULT '',
    responsable_parentesco TEXT NOT NULL DEFAULT '',
    telefono_principal TEXT NOT NULL DEFAULT '',
    telefono_secundario TEXT NOT NULL DEFAULT '',
    whatsapp TEXT NOT NULL DEFAULT '',
    correo TEXT NOT NULL DEFAULT '',
    direccion TEXT NOT NULL DEFAULT '',
    emergencia_nombre TEXT NOT NULL DEFAULT '',
    emergencia_telefono TEXT NOT NULL DEFAULT '',
    consentimiento_datos INTEGER NOT NULL DEFAULT 0,
    consentimiento_whatsapp INTEGER NOT NULL DEFAULT 0,
    es_demo INTEGER NOT NULL DEFAULT 0,
    busqueda TEXT NOT NULL DEFAULT '',
    creado_en TEXT NOT NULL,
    actualizado_en TEXT NOT NULL
  );
  CREATE INDEX idx_pacientes_busqueda ON pacientes (busqueda);
  CREATE INDEX idx_pacientes_apellidos ON pacientes (apellidos, nombres);

  CREATE TABLE historias_clinicas (
    paciente_id TEXT PRIMARY KEY NOT NULL REFERENCES pacientes (id) ON DELETE CASCADE,
    antecedentes_personales TEXT NOT NULL DEFAULT '',
    antecedentes_familiares TEXT NOT NULL DEFAULT '',
    antecedentes_perinatales TEXT NOT NULL DEFAULT '',
    antecedentes_quirurgicos TEXT NOT NULL DEFAULT '',
    alergias TEXT NOT NULL DEFAULT '',
    medicamentos_actuales TEXT NOT NULL DEFAULT '',
    vacunas TEXT NOT NULL DEFAULT '',
    hospitalizaciones TEXT NOT NULL DEFAULT '',
    diagnosticos_previos TEXT NOT NULL DEFAULT '',
    actualizado_en TEXT
  );

  CREATE TABLE consultas (
    id TEXT PRIMARY KEY NOT NULL,
    paciente_id TEXT NOT NULL REFERENCES pacientes (id) ON DELETE CASCADE,
    fecha_hora TEXT NOT NULL,
    motivo TEXT NOT NULL DEFAULT '',
    enfermedad_actual TEXT NOT NULL DEFAULT '',
    sintomas TEXT NOT NULL DEFAULT '',
    exploracion_fisica TEXT NOT NULL DEFAULT '',
    temperatura_c REAL,
    frecuencia_cardiaca REAL,
    frecuencia_respiratoria REAL,
    saturacion_o2 REAL,
    presion_sistolica REAL,
    presion_diastolica REAL,
    peso_kg REAL,
    talla_cm REAL,
    tipo_medicion TEXT CHECK (tipo_medicion IN ('acostado', 'de_pie')),
    perimetro_cefalico_cm REAL,
    diagnosticos TEXT NOT NULL DEFAULT '',
    estudios_solicitados TEXT NOT NULL DEFAULT '',
    tratamiento TEXT NOT NULL DEFAULT '',
    indicaciones TEXT NOT NULL DEFAULT '',
    fecha_seguimiento TEXT,
    creado_en TEXT NOT NULL
  );
  CREATE INDEX idx_consultas_paciente ON consultas (paciente_id, fecha_hora);

  CREATE TABLE notas_aclaratorias (
    id TEXT PRIMARY KEY NOT NULL,
    consulta_id TEXT NOT NULL REFERENCES consultas (id) ON DELETE CASCADE,
    texto TEXT NOT NULL,
    creado_en TEXT NOT NULL
  );
  CREATE INDEX idx_notas_consulta ON notas_aclaratorias (consulta_id, creado_en);

  CREATE TABLE bitacora (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    fecha TEXT NOT NULL,
    entidad TEXT NOT NULL,
    entidad_id TEXT NOT NULL,
    accion TEXT NOT NULL,
    datos_anteriores TEXT
  );
  CREATE INDEX idx_bitacora_entidad ON bitacora (entidad, entidad_id);

  -- Las consultas guardadas no se pueden modificar: las correcciones se agregan como notas.
  CREATE TRIGGER consultas_sin_modificar BEFORE UPDATE ON consultas
  BEGIN
    SELECT RAISE(ABORT, 'Las consultas guardadas no se modifican; agregue una nota aclaratoria.');
  END;
  CREATE TRIGGER notas_sin_modificar BEFORE UPDATE ON notas_aclaratorias
  BEGIN
    SELECT RAISE(ABORT, 'Las notas aclaratorias no se modifican.');
  END;

  -- Solo se pueden borrar datos de pacientes ficticios de demostración.
  CREATE TRIGGER pacientes_reales_sin_borrar BEFORE DELETE ON pacientes
  WHEN OLD.es_demo = 0
  BEGIN
    SELECT RAISE(ABORT, 'Los expedientes reales no se eliminan desde la app.');
  END;
  `,

  // Versión 2: edema bilateral (la OMS no calcula indicadores de peso si hay edema)
  `
  ALTER TABLE consultas ADD COLUMN edema INTEGER NOT NULL DEFAULT 0;
  `,

  // Versión 3: síndrome de Down (usa las curvas de crecimiento específicas del CDC)
  `
  ALTER TABLE pacientes ADD COLUMN sindrome_down INTEGER NOT NULL DEFAULT 0;
  `,

  // Versión 4: agenda (citas, bloqueos de horario y configuración)
  // Las horas son hora local del consultorio, en texto "AAAA-MM-DDTHH:mm".
  `
  CREATE TABLE configuracion (
    clave TEXT PRIMARY KEY NOT NULL,
    valor TEXT NOT NULL
  );

  CREATE TABLE citas (
    id TEXT PRIMARY KEY NOT NULL,
    paciente_id TEXT REFERENCES pacientes (id) ON DELETE CASCADE,
    nombre_contacto TEXT NOT NULL DEFAULT '',
    telefono_contacto TEXT NOT NULL DEFAULT '',
    inicio TEXT NOT NULL,
    fin TEXT NOT NULL,
    tipo TEXT NOT NULL CHECK (tipo IN ('primera', 'control')),
    estado TEXT NOT NULL CHECK (estado IN ('solicitada', 'pendiente', 'confirmada', 'presente', 'completada', 'cancelada', 'no_asistio')),
    motivo TEXT NOT NULL DEFAULT '',
    notas TEXT NOT NULL DEFAULT '',
    consulta_id TEXT REFERENCES consultas (id),
    creado_en TEXT NOT NULL,
    actualizado_en TEXT NOT NULL,
    CHECK (fin > inicio),
    CHECK (paciente_id IS NOT NULL OR nombre_contacto != '')
  );
  CREATE INDEX idx_citas_inicio ON citas (inicio);
  CREATE INDEX idx_citas_paciente ON citas (paciente_id, inicio);

  CREATE TABLE bloqueos (
    id TEXT PRIMARY KEY NOT NULL,
    inicio TEXT NOT NULL,
    fin TEXT NOT NULL,
    motivo TEXT NOT NULL DEFAULT '',
    creado_en TEXT NOT NULL,
    CHECK (fin > inicio)
  );
  CREATE INDEX idx_bloqueos_inicio ON bloqueos (inicio);

  -- Candados contra citas duplicadas: una cita activa no puede traslaparse con otra cita activa
  -- ni con un horario bloqueado. Las canceladas y las de "no asistió" liberan el horario.
  CREATE TRIGGER citas_sin_traslape_al_crear BEFORE INSERT ON citas
  WHEN NEW.estado NOT IN ('cancelada', 'no_asistio')
  BEGIN
    SELECT RAISE(ABORT, 'TRASLAPE: ya existe una cita en ese horario.')
    WHERE EXISTS (
      SELECT 1 FROM citas c
      WHERE c.estado NOT IN ('cancelada', 'no_asistio') AND c.inicio < NEW.fin AND c.fin > NEW.inicio
    );
    SELECT RAISE(ABORT, 'BLOQUEO: ese horario está bloqueado.')
    WHERE EXISTS (SELECT 1 FROM bloqueos b WHERE b.inicio < NEW.fin AND b.fin > NEW.inicio);
  END;

  CREATE TRIGGER citas_sin_traslape_al_cambiar BEFORE UPDATE ON citas
  WHEN NEW.estado NOT IN ('cancelada', 'no_asistio')
  BEGIN
    SELECT RAISE(ABORT, 'TRASLAPE: ya existe una cita en ese horario.')
    WHERE EXISTS (
      SELECT 1 FROM citas c
      WHERE c.id != NEW.id AND c.estado NOT IN ('cancelada', 'no_asistio') AND c.inicio < NEW.fin AND c.fin > NEW.inicio
    );
  END;

  CREATE TRIGGER citas_sin_bloqueo_al_mover BEFORE UPDATE ON citas
  WHEN NEW.estado NOT IN ('cancelada', 'no_asistio')
    AND (NEW.inicio != OLD.inicio OR NEW.fin != OLD.fin OR OLD.estado IN ('cancelada', 'no_asistio'))
  BEGIN
    SELECT RAISE(ABORT, 'BLOQUEO: ese horario está bloqueado.')
    WHERE EXISTS (SELECT 1 FROM bloqueos b WHERE b.inicio < NEW.fin AND b.fin > NEW.inicio);
  END;

  CREATE TRIGGER bloqueos_sin_citas BEFORE INSERT ON bloqueos
  BEGIN
    SELECT RAISE(ABORT, 'TRASLAPE: hay citas activas en ese horario.')
    WHERE EXISTS (
      SELECT 1 FROM citas c
      WHERE c.estado NOT IN ('cancelada', 'no_asistio') AND c.inicio < NEW.fin AND c.fin > NEW.inicio
    );
  END;
  `,

  // Versión 5: mensajes de WhatsApp abiertos desde la app y controles descartados
  // (no se guarda el texto de los mensajes, solo el tipo y la fecha).
  `
  CREATE TABLE mensajes_whatsapp (
    id TEXT PRIMARY KEY NOT NULL,
    paciente_id TEXT REFERENCES pacientes (id) ON DELETE CASCADE,
    cita_id TEXT REFERENCES citas (id) ON DELETE SET NULL,
    tipo TEXT NOT NULL CHECK (tipo IN ('recordatorio', 'propuesta', 'general')),
    telefono TEXT NOT NULL,
    creado_en TEXT NOT NULL
  );
  CREATE INDEX idx_mensajes_paciente ON mensajes_whatsapp (paciente_id, creado_en);
  CREATE INDEX idx_mensajes_cita ON mensajes_whatsapp (cita_id);

  CREATE TABLE controles_descartados (
    paciente_id TEXT NOT NULL REFERENCES pacientes (id) ON DELETE CASCADE,
    clave TEXT NOT NULL,
    creado_en TEXT NOT NULL,
    PRIMARY KEY (paciente_id, clave)
  );
  `,

  // Versión 6: sincronización entre equipos (teléfono y computadora).
  // Tablas solo de este equipo (no se respaldan ni se envían) y triggers que anotan cada cambio.
  `
  CREATE TABLE sync_control (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    activo INTEGER NOT NULL DEFAULT 0,
    aplicando INTEGER NOT NULL DEFAULT 0
  );
  INSERT INTO sync_control (id) VALUES (1);

  -- Filas cambiadas en este equipo que falta enviar (una sola anotación por fila).
  CREATE TABLE sync_pendientes (
    tabla TEXT NOT NULL,
    clave TEXT NOT NULL,
    momento TEXT NOT NULL,
    PRIMARY KEY (tabla, clave)
  );
  -- Versión más reciente conocida de cada fila (para que gane el último cambio).
  CREATE TABLE sync_versiones (
    tabla TEXT NOT NULL,
    clave TEXT NOT NULL,
    momento TEXT NOT NULL,
    dispositivo TEXT NOT NULL,
    PRIMARY KEY (tabla, clave)
  );
  CREATE TABLE sync_estado (
    clave TEXT PRIMARY KEY NOT NULL,
    valor TEXT NOT NULL
  );
  -- Cambios recibidos que todavía no se pudieron aplicar (por ejemplo, llegó una consulta antes que su expediente).
  CREATE TABLE sync_por_aplicar (
    seq INTEGER PRIMARY KEY NOT NULL,
    carga TEXT NOT NULL,
    error TEXT NOT NULL,
    intentos INTEGER NOT NULL DEFAULT 1
  );
  -- Avisos para el médico (expediente repetido, citas encimadas desde dos equipos...).
  CREATE TABLE sync_avisos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    momento TEXT NOT NULL,
    mensaje TEXT NOT NULL
  );

  -- La bitácora necesita un identificador común a todos los equipos.
  ALTER TABLE bitacora ADD COLUMN uid TEXT;
  UPDATE bitacora SET uid = lower(hex(randomblob(16))) WHERE uid IS NULL;
  CREATE UNIQUE INDEX idx_bitacora_uid ON bitacora (uid);
  CREATE TRIGGER bitacora_uid AFTER INSERT ON bitacora WHEN NEW.uid IS NULL
  BEGIN
    UPDATE bitacora SET uid = lower(hex(randomblob(16))) WHERE id = NEW.id;
  END;

  -- Los candados de la agenda siguen igual para lo que se hace en este equipo, pero no rechazan una cita que
  -- ya se guardó en otro equipo (si se encima, la app lo avisa para reprogramar una de las dos).
  DROP TRIGGER citas_sin_traslape_al_crear;
  DROP TRIGGER citas_sin_traslape_al_cambiar;
  DROP TRIGGER citas_sin_bloqueo_al_mover;
  DROP TRIGGER bloqueos_sin_citas;

  CREATE TRIGGER citas_sin_traslape_al_crear BEFORE INSERT ON citas
  WHEN NEW.estado NOT IN ('cancelada', 'no_asistio') AND (SELECT aplicando FROM sync_control WHERE id = 1) = 0
  BEGIN
    SELECT RAISE(ABORT, 'TRASLAPE: ya existe una cita en ese horario.')
    WHERE EXISTS (
      SELECT 1 FROM citas c
      WHERE c.estado NOT IN ('cancelada', 'no_asistio') AND c.inicio < NEW.fin AND c.fin > NEW.inicio
    );
    SELECT RAISE(ABORT, 'BLOQUEO: ese horario está bloqueado.')
    WHERE EXISTS (SELECT 1 FROM bloqueos b WHERE b.inicio < NEW.fin AND b.fin > NEW.inicio);
  END;

  CREATE TRIGGER citas_sin_traslape_al_cambiar BEFORE UPDATE ON citas
  WHEN NEW.estado NOT IN ('cancelada', 'no_asistio') AND (SELECT aplicando FROM sync_control WHERE id = 1) = 0
  BEGIN
    SELECT RAISE(ABORT, 'TRASLAPE: ya existe una cita en ese horario.')
    WHERE EXISTS (
      SELECT 1 FROM citas c
      WHERE c.id != NEW.id AND c.estado NOT IN ('cancelada', 'no_asistio') AND c.inicio < NEW.fin AND c.fin > NEW.inicio
    );
  END;

  CREATE TRIGGER citas_sin_bloqueo_al_mover BEFORE UPDATE ON citas
  WHEN NEW.estado NOT IN ('cancelada', 'no_asistio')
    AND (NEW.inicio != OLD.inicio OR NEW.fin != OLD.fin OR OLD.estado IN ('cancelada', 'no_asistio'))
    AND (SELECT aplicando FROM sync_control WHERE id = 1) = 0
  BEGIN
    SELECT RAISE(ABORT, 'BLOQUEO: ese horario está bloqueado.')
    WHERE EXISTS (SELECT 1 FROM bloqueos b WHERE b.inicio < NEW.fin AND b.fin > NEW.inicio);
  END;

  CREATE TRIGGER bloqueos_sin_citas BEFORE INSERT ON bloqueos
  WHEN (SELECT aplicando FROM sync_control WHERE id = 1) = 0
  BEGIN
    SELECT RAISE(ABORT, 'TRASLAPE: hay citas activas en ese horario.')
    WHERE EXISTS (
      SELECT 1 FROM citas c
      WHERE c.estado NOT IN ('cancelada', 'no_asistio') AND c.inicio < NEW.fin AND c.fin > NEW.inicio
    );
  END;
  ` +
    // Las 10 tablas de la versión 6 (lista fija: las tablas futuras tendrán sus triggers en otra migración).
    sqlTriggersCaptura(TABLAS_SYNC.slice(0, 10)),

  // Versión 7: caja del consultorio (cobros y cierre diario).
  `
  CREATE TABLE cobros (
    id TEXT PRIMARY KEY NOT NULL,
    fecha TEXT NOT NULL,                       -- fecha y hora ISO del cobro
    dia TEXT NOT NULL,                         -- día local AAAA-MM-DD (para el cierre)
    paciente_id TEXT REFERENCES pacientes (id) ON DELETE CASCADE,
    consulta_id TEXT REFERENCES consultas (id) ON DELETE CASCADE,
    concepto TEXT NOT NULL,
    monto_centavos INTEGER NOT NULL CHECK (monto_centavos > 0),
    forma TEXT NOT NULL CHECK (forma IN ('efectivo', 'tarjeta', 'transferencia')),
    nota TEXT NOT NULL DEFAULT '',
    anulado INTEGER NOT NULL DEFAULT 0,
    motivo_anulacion TEXT NOT NULL DEFAULT '',
    creado_en TEXT NOT NULL,
    actualizado_en TEXT NOT NULL
  );
  CREATE INDEX idx_cobros_dia ON cobros (dia);
  CREATE INDEX idx_cobros_consulta ON cobros (consulta_id);

  CREATE TABLE cierres (
    dia TEXT PRIMARY KEY NOT NULL,
    cerrado_en TEXT NOT NULL,
    total_centavos INTEGER NOT NULL,
    cantidad INTEGER NOT NULL,
    resumen TEXT NOT NULL,                     -- JSON con el total por forma de pago
    nota TEXT NOT NULL DEFAULT ''
  );

  -- Un día cerrado ya no acepta cobros nuevos ni cambios (hay que reabrirlo). No aplica a lo que llega de otro equipo.
  CREATE TRIGGER cobros_dia_cerrado_crear BEFORE INSERT ON cobros
  WHEN (SELECT aplicando FROM sync_control WHERE id = 1) = 0 AND EXISTS (SELECT 1 FROM cierres WHERE dia = NEW.dia)
  BEGIN
    SELECT RAISE(ABORT, 'CERRADO: ese día ya está cerrado. Reábralo para agregar cobros.');
  END;

  CREATE TRIGGER cobros_dia_cerrado_cambiar BEFORE UPDATE ON cobros
  WHEN (SELECT aplicando FROM sync_control WHERE id = 1) = 0 AND EXISTS (SELECT 1 FROM cierres WHERE dia IN (OLD.dia, NEW.dia))
  BEGIN
    SELECT RAISE(ABORT, 'CERRADO: ese día ya está cerrado. Reábralo para hacer cambios.');
  END;

  -- Los cobros no se borran: se anulan con un motivo (queda el registro). Solo desaparecen junto con un
  -- paciente de demostración.
  CREATE TRIGGER cobros_sin_borrar BEFORE DELETE ON cobros
  WHEN (SELECT aplicando FROM sync_control WHERE id = 1) = 0
    AND (OLD.paciente_id IS NULL OR EXISTS (SELECT 1 FROM pacientes WHERE id = OLD.paciente_id))
  BEGIN
    SELECT RAISE(ABORT, 'Los cobros no se borran: anúlelos indicando el motivo.');
  END;
  ` +
    sqlTriggersCaptura(TABLAS_SYNC.slice(10, 12)),

  // Versión 8: recetas médicas y medicamentos favoritos.
  `
  CREATE TABLE recetas (
    id TEXT PRIMARY KEY NOT NULL,
    paciente_id TEXT NOT NULL REFERENCES pacientes (id) ON DELETE CASCADE,
    consulta_id TEXT REFERENCES consultas (id) ON DELETE CASCADE,
    fecha TEXT NOT NULL,                       -- fecha y hora ISO de la receta
    indicaciones TEXT NOT NULL,                -- JSON: lista de indicaciones en orden
    creado_en TEXT NOT NULL
  );
  CREATE INDEX idx_recetas_paciente ON recetas (paciente_id, fecha);
  CREATE INDEX idx_recetas_consulta ON recetas (consulta_id);

  -- Como las consultas, una receta emitida no se modifica: para corregir se hace una nueva.
  CREATE TRIGGER recetas_sin_modificar BEFORE UPDATE ON recetas
  WHEN (SELECT aplicando FROM sync_control WHERE id = 1) = 0
  BEGIN
    SELECT RAISE(ABORT, 'Una receta emitida no se modifica; haga una receta nueva.');
  END;

  CREATE TABLE medicamentos_favoritos (
    id TEXT PRIMARY KEY NOT NULL,
    texto TEXT NOT NULL,                       -- indicación completa, como se imprime
    usos INTEGER NOT NULL DEFAULT 0,
    creado_en TEXT NOT NULL,
    actualizado_en TEXT NOT NULL
  );
  ` +
    sqlTriggersCaptura(TABLAS_SYNC.slice(12, 14)),

  // Versión 9: peso del paciente impreso en la receta (el de ese momento queda guardado con la receta).
  `
  ALTER TABLE recetas ADD COLUMN peso_kg REAL;
  `,

  // Versión 10: constancias médicas (hoja carta: constancia con el formato de la receta + diagnósticos, con firma y sello).
  `
  CREATE TABLE constancias (
    id TEXT PRIMARY KEY NOT NULL,
    paciente_id TEXT NOT NULL REFERENCES pacientes (id) ON DELETE CASCADE,
    consulta_id TEXT REFERENCES consultas (id) ON DELETE CASCADE,
    tipo TEXT NOT NULL,                        -- atencion | reposo | buena_salud | libre
    fecha TEXT NOT NULL,                       -- fecha y hora ISO de emisión
    texto TEXT NOT NULL,                       -- texto tal como se imprime
    diagnosticos TEXT NOT NULL,                -- JSON: lista de diagnósticos
    creado_en TEXT NOT NULL
  );
  CREATE INDEX idx_constancias_paciente ON constancias (paciente_id, fecha);
  CREATE INDEX idx_constancias_consulta ON constancias (consulta_id);

  -- Una constancia emitida no se modifica: para corregir se hace una nueva.
  CREATE TRIGGER constancias_sin_modificar BEFORE UPDATE ON constancias
  WHEN (SELECT aplicando FROM sync_control WHERE id = 1) = 0
  BEGIN
    SELECT RAISE(ABORT, 'Una constancia emitida no se modifica; haga una nueva.');
  END;
  ` +
    sqlTriggersCaptura(TABLAS_SYNC.slice(14, 15)),

  // Versión 11: felicitaciones de cumpleaños enviadas por WhatsApp (una por paciente y año).
  `
  CREATE TABLE felicitaciones (
    paciente_id TEXT NOT NULL REFERENCES pacientes (id) ON DELETE CASCADE,
    anio INTEGER NOT NULL,
    telefono TEXT NOT NULL,
    creado_en TEXT NOT NULL,
    PRIMARY KEY (paciente_id, anio)
  );
  ` +
    sqlTriggersCaptura(TABLAS_SYNC.slice(15, 16)),

  // Versión 12: ajustes que pertenecen solo a este equipo (clave de acceso y bloqueo).
  // No se sincronizan ni entran en los respaldos.
  `
  CREATE TABLE ajustes_locales (
    clave TEXT PRIMARY KEY NOT NULL,
    valor TEXT NOT NULL
  );
  `,

  // Versión 13: expediente como documento (decisión del médico, 25 nov 2026).
  // Cada visita lleva un texto libre; se puede corregir solo el mismo día (la app revisa el día local;
  // la base de datos, como seguro, no deja cambiar visitas de más de 36 horas). Después, notas aclaratorias.
  `
  ALTER TABLE consultas ADD COLUMN texto TEXT NOT NULL DEFAULT '';
  ALTER TABLE consultas ADD COLUMN actualizado_en TEXT;
  DROP TRIGGER consultas_sin_modificar;
  CREATE TRIGGER consultas_solo_mismo_dia BEFORE UPDATE ON consultas
  WHEN (SELECT aplicando FROM sync_control WHERE id = 1) = 0
    AND julianday('now') - julianday(OLD.creado_en) > 1.5
  BEGIN
    SELECT RAISE(ABORT, 'Solo se puede corregir una visita el mismo día; después agregue una nota aclaratoria.');
  END;
  `,

  // Versión 14: "escribirle en 3 días" para saber cómo sigue el paciente (decisión del médico, 5 dic 2026).
  // En tabla aparte para poder marcarlo como escrito días después sin tocar la visita.
  `
  CREATE TABLE por_escribir (
    consulta_id TEXT PRIMARY KEY NOT NULL REFERENCES consultas (id) ON DELETE CASCADE,
    paciente_id TEXT NOT NULL REFERENCES pacientes (id) ON DELETE CASCADE,
    fecha TEXT NOT NULL,
    activo INTEGER NOT NULL DEFAULT 1,
    escrito_en TEXT,
    creado_en TEXT NOT NULL,
    actualizado_en TEXT NOT NULL
  );
  CREATE INDEX por_escribir_pendientes ON por_escribir (activo, escrito_en, fecha);
  ` +
    sqlTriggersCaptura(TABLAS_SYNC.slice(16, 17)),

  // Versión 15: eliminar expedientes repetidos (decisión del médico, 15 dic 2026), solo si están vacíos:
  // sin visitas, recetas, constancias ni cobros. Vale también cuando el borrado llega del otro equipo.
  `
  DROP TRIGGER pacientes_reales_sin_borrar;
  CREATE TRIGGER pacientes_reales_sin_borrar BEFORE DELETE ON pacientes
  WHEN OLD.es_demo = 0 AND (
    EXISTS (SELECT 1 FROM consultas WHERE paciente_id = OLD.id)
    OR EXISTS (SELECT 1 FROM recetas WHERE paciente_id = OLD.id)
    OR EXISTS (SELECT 1 FROM constancias WHERE paciente_id = OLD.id)
    OR EXISTS (SELECT 1 FROM cobros WHERE paciente_id = OLD.id)
  )
  BEGIN
    SELECT RAISE(ABORT, 'Solo se puede eliminar un expediente sin visitas, recetas, constancias ni cobros.');
  END;
  `,
];

export async function migrarBaseDeDatos(db: SQLiteDatabase): Promise<void> {
  await db.execAsync('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  const fila = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
  let version = fila?.user_version ?? 0;

  while (version < MIGRACIONES.length) {
    const sql = MIGRACIONES[version];
    await db.withTransactionAsync(async () => {
      await db.execAsync(sql);
    });
    version += 1;
    // PRAGMA no acepta parámetros; `version` es un número controlado por la app.
    await db.execAsync(`PRAGMA user_version = ${version}`);
  }
}
