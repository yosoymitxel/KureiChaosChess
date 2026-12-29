# Zugzwang: producto

## Qué es

Ajedrez mutante en formato roguelike de mesa. Una run es una torre de 5 a 15 pisos; cada piso es
una partida en un tablero procedural con agujeros, piezas extra (guardia, consejero, elefante,
camello, cañón) y un modificador (coronación, terreno inestable, prisa, niebla). Ganar da
mutaciones que cambian cómo se mueven tus piezas. El último piso es un jefe de varias casillas.

## Para quién

Gente que ya sabe mover las piezas de ajedrez y quiere partidas cortas con sorpresas, en
móvil o escritorio, sola contra bots o con amigos en el mismo dispositivo.

## Escena de uso

Una partida de 5 a 10 minutos, a menudo en el móvil y a ratos sueltos. Por eso: textos cortos,
todo se puede hacer con un dedo, con ratón o con teclado, y la run se guarda sola.

## Superficie y modo

- Partida: **Operate**. El tablero es la tarea; la interfaz se aparta.
- Menú, mapa y recompensas: **Experience**. El objeto (el diorama, el tablero de la run, las
  cartas) manda desde el primer vistazo.

## Verdad del producto

- La partida se guarda en `localStorage`. La cuenta con correo es opcional y solo sirve para llevar la partida a otro aparato (Supabase).
- Datos de balance: solo con permiso del jugador (aviso tras la primera partida, interruptor en Ajustes) sale un resumen por
  partida: mesa, turnos, movilidad, cartas y resultado. Sin usuario, aparato ni hora. Detalle en `docs/BALANCE.md`.
- No hay publicidad ni rastreadores de terceros.
- Los números que se muestran (piezas, vidas, turnos) salen del estado real de la partida.
- No hay testimonios, estadísticas inventadas ni enlaces a páginas que no existan.
