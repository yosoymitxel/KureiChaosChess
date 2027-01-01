<h1 align="center">Kure'i Chaos Chess</h1>

<p align="center">Ajedrez que muta en cada piso.<br>
<a href="https://yosoymitxel.github.io/KureiChaosChess/"><b>Jugar en el navegador</b></a> · <a href="https://yosoymitxel.itch.io/kurei-chaos-chess">itch.io</a><br>
<sub>Gratis, en celular o PC, en español e inglés</sub></p>

![El menú, con el Titán esperando frente a tus piezas](docs/img/menu-walnut.jpg)

Subís una torre de partidas de ajedrez. En cada piso las reglas cambian: el tablero tiene agujeros, el suelo se hiela o una niebla tapa medio campo. Ganás capturando al rey, te llevás una recompensa y elegís por dónde seguir. Si perdés, arrancás de nuevo con otra torre.

| | |
|---|---|
| ![Un piso con agujeros en el tablero y tres cartas en la mano](docs/img/partida.jpg) | ![El mismo piso con la mesa pixelada](docs/img/partida-pixel.jpg) |

- **11 piezas:** las de siempre y otras como la guardia, el camello y el cañón.
- **Mutaciones y cartas** que cambian cómo se mueven tus piezas.
- **7 jefes** que ocupan varias casillas y aguantan varios golpes.
- **28 minijuegos** en el camino, varios inspirados en clásicos de NES.
- **Partida local** de a dos en el mismo aparato: ajedrez, hockey de mesa, conecta 4 y damas.
- **Jardín, tienda y logros** entre partida y partida.

## Cómo se juega

Tocá una pieza y después su destino. Tocá una pieza enemiga para ver hasta dónde llega. Podés jugar una carta por turno. Con teclado: flechas, Enter para elegir y Escape para pausar.

## Correrlo en tu máquina

No se compila:

```bash
git clone --depth 1 https://github.com/yosoymitxel/KureiChaosChess
cd KureiChaosChess
npx http-server -p 8123 -c-1 .
```

Está hecho con HTML, CSS y JavaScript, más Preact, anime.js y Motion. La [guía de desarrollo](docs/DESARROLLO.md) explica cómo sumar piezas, jefes o minijuegos.

## Créditos

Diseño y desarrollo: [yosoymitxel](https://github.com/yosoymitxel).

- Música: Open Lo-Fi (btahir) y Ninja Adventure (Pixel-boy), CC0.
- Sonidos: Kenney, OpenGameArt y Ninja Adventure, CC0.
- Piedras del estanque: Kenney (RTS Medieval), CC0.
- Koi del estanque: adaptados de [nagomi](https://github.com/msk1039/nagomi), PolyForm Noncommercial 1.0.0. Required Notice: Copyright 2026 Mayank Kadam (https://github.com/msk1039).
- Efectos del jardín: [pixelfx](https://github.com/patch-gg/pixelfx), MIT.
- Letras: Bricolage Grotesque y Jersey 10 (SIL OFL).
