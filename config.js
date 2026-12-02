// Site settings — edit freely.
window.SITE = {
  title: 'Vitali Fischer – Hairstylist in Hannover',  // browser tab title
  hint: 'Ziehen zum Erkunden  ·  Strg + Scrollen zum Zoomen',

  cellWidth: 380,      // grid cell size; larger = more air between images
  cellHeight: 460,
  emptyCells: 0.10,    // share of empty cells (0 … 0.4)
  minScale: 0.5,       // smallest / largest card relative to its cell
  maxScale: 1.0,
  repelRadius: 420,    // cursor push: radius in screen px (0 = off)
  repelForce: 20,      // cursor push: how far cards move, px
  mobileZoom: 0.5,     // start zoom on phones (1 = 100%)
  overlap: 0.35,       // share of cards that slide onto a neighbour (0 = none, 0.6 = lots)
  drift: true          // cards lag slightly behind when you fling the canvas
};
