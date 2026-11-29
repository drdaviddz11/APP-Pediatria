// Botón para descargar el expediente completo (datos, antecedentes y todas las visitas) en Word.

import { useSQLiteContext } from 'expo-sqlite';
import { useState } from 'react';
import { Text, View } from 'react-native';
import { generarExpedienteWord } from '../db/expedienteWord';
import { guardarArchivo } from '../respaldo/archivos';
import { Boton, estilos } from './componentes';
import { Alert } from './dialogo';
import { espacio } from './tema';

export function DescargarWord({ pacienteId }: { pacienteId: string }) {
  const db = useSQLiteContext();
  const [trabajando, setTrabajando] = useState(false);

  async function descargar() {
    setTrabajando(true);
    try {
      const { nombre, datos } = await generarExpedienteWord(db, pacienteId);
      await guardarArchivo(nombre, datos, {
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        UTI: 'org.openxmlformats.wordprocessingml.document',
        titulo: 'Expediente en Word',
      });
    } catch (e) {
      Alert.alert('No se pudo descargar', e instanceof Error ? e.message : String(e));
    } finally {
      setTrabajando(false);
    }
  }

  return (
    <View style={{ gap: espacio.s, marginTop: espacio.l }}>
      <Boton texto={trabajando ? 'Preparando…' : '⬇ Descargar expediente en Word'} variante="secundario" onPress={() => void descargar()} deshabilitado={trabajando} />
      <Text style={estilos.suave}>
        Incluye los datos del paciente, los antecedentes y todas las visitas con sus medidas, diagnóstico nutricional, recetas, notas y
        citas de control. Contiene información clínica: guárdelo en un lugar seguro.
      </Text>
    </View>
  );
}
