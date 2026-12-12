# Credits & sources

- `vendor/` — three.js r170 (+ RoundedBoxGeometry, RoomEnvironment addons), MIT — https://threejs.org
- Kart 3D model — "3D Kart", free model from CGTrader (https://www.cgtrader.com/free-3d-models/vehicle/other/3d-kart), downloaded by the user; see that page for its licence. `assets/kart/kart.obj` is the original; `assets/kart/convert.py` turns it into `kart-model.js` (orientation, scale, wheels split out). Materials/textures are added in code.
- Driver, steering wheel, engine sound, track scenery: generated in code. (Without kart-model.js the game falls back to its own procedural kart.)
- `assets/tracks/park.png`, `assets/tracks/oval.png` — reference images supplied by the user; the built-in tracks are hand-traced from them (tracks.js).
- Sodi weights/dimensions — https://www.sodikart.com/en-gb/karts/rental (RT10, SR5, SR6, Sport, GT5R pages); GT5 GX390 top speed — https://www.palmersport.com/our-cars/sodi-gt5-kart
- Honda GX power/torque — Honda GX spec sheets (GX270: 6.3 kW / 19.1 Nm, GX390: 8.7 kW / 26.5 Nm)

Bots: racing line + pure-pursuit drivers in bots.js (tested in test.js).

Run: `python3 -m http.server` in this folder, open http://localhost:8000 (ES modules need http, not file://).

- Head tracking: Google MediaPipe Tasks Vision 1.3.0 + face_landmarker model (Apache 2.0, vendor/mediapipe/LICENSE), runs locally in the browser.

## Venue reference photos (assets/reference/, used only as a visual reference for modelling, not shipped as textures)
- xtreme_tbs.jpg: Xtreme Racing, Fantasy Kingdom (The Business Standard, 16 Jan 2022) https://www.tbsnews.net/economy/corporates/xtreme-racing-go-kart-pioneer-auto-motor-racing-sports-bangladesh-358408
- courtside_tbs.jpg: GoKart Courtside (The Business Standard, 13 Jan 2022) https://www.tbsnews.net/features/panorama/go-kart-courtside-advancing-amusement-eastern-dhaka-356824
- courtside_steemit.jpg: GoKart Courtside at night (@sohanurrahman, Steemit, Aug 2026; EXIF/GPS stripped) https://steemit.com/story-on-steem/@sohanurrahman/gokart-courtside-dhaka
- courtside_stallion.jpg: GoKart Courtside pit area (The Stallion, Feb 2022) https://thestallion.dreamhosters.com/reviews/go-kart-courtside-fancy-disappointment/
- Courtside lap length 460 m: The Business Standard article above. Xtreme Racing 2023 Bruvana challenge best times 25.650 / 25.710 / 25.711 s: https://www.tbsnews.net/economy/corporates/bruvana-go-kart-challenge-2023-declares-champion-track-699382
