# Fuentes Tengwar

## Fuentes incluidas

El repositorio trae **Tengwar Telcontar**:

- `tengtelc.ttf` (regular)
- `tengtelcb.ttf` (negrita)

`css/theme.css` las declara como familia **TengwarElfic** (pesos 400 y 700) y
`js/ui.js` las usa para dibujar las palabras en Tengwar. Los glifos se escriben en el rango PUA de
las Free Tengwar Font Project:

- Letras (tengwar): `U+E000–U+E02E`
- Tehtar (vocales y marcas): `U+E040–U+E05A`

## Renderizado de tehtar en navegador

Tengwar Telcontar usa reglas Graphite para colocar las marcas vocálicas. Los
navegadores que no ejecutan esas reglas muestran el círculo punteado de respaldo.
Para evitarlo, `tengtelc-tehtars.svg` reutiliza los contornos `.norm` de las cinco
vocales y omite el componente `uni25CC`; `js/ui.js` las coloca manualmente sobre
el grupo consonántico. Es una composición estática y no sustituye todo el sistema
Graphite (por ejemplo, no calcula anclajes diferentes para cada tengwa).

Los contornos SVG se derivan de Tengwar Telcontar 0.08, de Johan Winge, distribuida
bajo GPL-3.0-or-later; conserva la atribución. El texto de licencia está en
<https://www.gnu.org/licenses/gpl-3.0.txt>. La página de la fuente explica este comportamiento en
<https://freetengwar.sourceforge.net/tengtelc.html>.

## Cambiar de fuente

Si sustituyes los archivos por otra fuente Tengwar, comprueba que mapea los
glifos en ese mismo rango PUA (o actualiza `TENGWAR_PUA` y `TEHTAR` en
`js/ui.js`). Basta con reemplazar `tengtelc.ttf` y `tengtelcb.ttf` manteniendo
los nombres.

Para convertir TTF a WOFF2 (opcional, reduce el peso):

```bash
npx fonttools ttLib.woff2 compress tengtelc.ttf
```

y actualiza el `@font-face` de `css/theme.css` si cambias la extensión.

## Licencia

Las fuentes Tengwar tienen licencias propias (muchas son gratuitas solo para uso
no comercial). Revisa y conserva el archivo de licencia del autor original antes
de publicar el juego en GitHub Pages.
