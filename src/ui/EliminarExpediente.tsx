// Eliminar un expediente repetido: solo si está vacío (sin visitas, recetas, constancias ni cobros).

import { router } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { ContenidoPaciente, contenidoDePaciente, eliminarExpedienteVacio, motivoNoEliminar } from '../db/pacientes';
import { Boton, estilos } from './componentes';
import { Alert } from './dialogo';
import { espacio } from './tema';

export function EliminarExpediente({ pacienteId, nombre }: { pacienteId: string; nombre: string }) {
  const db = useSQLiteContext();
  const [contenido, setContenido] = useState<ContenidoPaciente | null>(null);
  const [trabajando, setTrabajando] = useState(false);

  useEffect(() => {
    void contenidoDePaciente(db, pacienteId).then(setContenido);
  }, [db, pacienteId]);

  // Solo se ofrece en expedientes vacíos, que es como quedan los repetidos.
  if (!contenido || motivoNoEliminar(contenido)) return null;

  function confirmar() {
    const citas = contenido?.citas ?? 0;
    Alert.alert(
      'Eliminar expediente repetido',
      `¿Eliminar el expediente de ${nombre}? No tiene visitas, recetas, constancias ni cobros.` +
        (citas ? ` Se borrarán también sus ${citas} ${citas === 1 ? 'cita' : 'citas'} de la agenda.` : '') +
        ' Se elimina también en sus otros equipos y no se puede deshacer.',
      [
        { text: 'Cancelar', style: 'cancel' },
        {
          text: 'Eliminar',
          style: 'destructive',
          onPress: async () => {
            setTrabajando(true);
            try {
              await eliminarExpedienteVacio(db, pacienteId);
              if (router.canDismiss()) router.dismissAll();
              router.replace('/pacientes');
            } catch (e) {
              Alert.alert('No se pudo eliminar', e instanceof Error ? e.message : String(e));
              setTrabajando(false);
            }
          },
        },
      ],
    );
  }

  return (
    <View style={{ gap: espacio.s, marginTop: espacio.l }}>
      <Boton texto="🗑 Eliminar expediente repetido" variante="peligro" onPress={confirmar} deshabilitado={trabajando} />
      <Text style={estilos.suave}>
        Aparece solo porque este expediente está vacío. Úselo si el paciente quedó registrado dos veces; el expediente bueno no se
        toca.
      </Text>
    </View>
  );
}
