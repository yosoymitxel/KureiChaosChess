# Balance: reparto y datos de partidas

## Reparto (src/game/generate.js)

- Cada bando lleva un cupo de piezas de largo alcance (torre, alfil, reina, cañón) según el tablero: `farQuota`, de 5 en 8×8 a 9 en 12×12.
- Al repartir, al menos el 60 % del ejército (70 % en tableros grandes) puede mover y hay 20 jugadas o más: `airArmy` corre las
  piezas encerradas a los flancos y `openHoles` rellena huecos que ahogan el frente. Nada empieza a tiro.
- `node tools/mobility-selfcheck.mjs` lo vigila; `node tools/mobility.mjs` lo mide con partidas enteras.

## Datos de partidas

Qué responde: qué mecánicas, tableros, tramos, formas y jefes se ganan demasiado o muy poco; dónde se deja la partida sin terminar;
en qué mesas el jugador se queda con tres piezas o menos para mover; cuánto dura una partida; qué cartas y mutaciones se eligen y con cuáles se gana.

| Evento | Cuándo | Qué lleva |
|---|---|---|
| `start` | se reparte una mesa de la run | piso, tramo, tamaño, forma, mecánica, jefe, dificultad, tutorial, experiencia (tres grupos) |
| `end` | se gana, pierde, empata, abandona o reinicia | lo anterior y turnos, tiempo pensando, piezas y jugadas disponibles, turnos trabados, mutaciones y cartas |
| `mini` | termina un minijuego | cuál, nivel, si se ganó |
| `pick` | se elige un premio | lo ofrecido y lo elegido |

- Nada sale hasta que el jugador acepta el aviso. Si dice que no, lo jugado se descarta. Se cambia en Ajustes → Datos de balance.
- No se guarda usuario, identificador, aparato, IP ni hora, solo el día. Las partidas de una misma persona no se pueden unir, así que
  alguien que juega mucho pesa más. Como en cualquier web, el servidor que recibe el envío ve la IP en sus registros técnicos.
- La base (`supabase/migrations/`) solo acepta claves conocidas con números, sí/no e ids cortos; 5000 filas por día y 180 días de historia.
- Ni el servidor local ni un navegador automatizado envían. Sin red, el envío se pierde y la partida sigue.
- Al cambiar el reparto o la dificultad, subir `BALANCE_VERSION` (src/game/balance-log.js) para comparar antes y después.

Dónde se ve: `balance.html`, en el navegador donde el dueño tiene abierta su cuenta del juego. Solo lo ven las cuentas de la tabla `balance_viewers`.
