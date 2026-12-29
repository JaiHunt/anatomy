# Human anatomy atlas

An interactive 3D human body you can peel apart from skin to skeleton. Every part can be clicked, read about and isolated.

## Run it

Double-click `Start anatomy.cmd`, or:

    node server.js        # then open http://localhost:5178

Needs Node 18+ and nothing else; the viewer's libraries are included.

## Controls

| Do this | To |
| --- | --- |
| Drag, scroll, right-drag | Rotate, zoom, pan |
| Male / Female | Change the body. The female one starts at the fascia, below the skin and fat |
| Lean and muscular / Obese | Change the body type; click again for the standard body. Obese is for the male body only |
| Peel away slider | Remove layers from the outside in |
| On / Ghost / Off | Set one layer; clicks pass through ghosted layers |
| Click a layer's name | Show that layer alone, with a faint skeleton |
| Click a part | Select it and read about it |
| Double-click, or Isolate (`I`) | View it alone, with labels |
| Pull apart | Spread the visible parts |
| `H`, `F`, `Esc`, `/`, `Ctrl+Z` | Hide, zoom to, back, search, undo |

Adding `#stomach`, `#heart` and so on to the address opens that part directly.

## Limits of the model

- The atlas scans one adult male body. The **female body is not a full female scan**: `tools/female.js` reshapes every bone to average adult female proportions (`RATIO`) and fits the hip bones, sacrum and coccyx to a real female scan, then `tools/body_types.js` moves the soft tissue to follow. Muscles are thinned by hand-set estimates (`SLIM`).
- The uterus, cervix, vagina, tubes, ovaries, their ligaments and the uterine vessels come from the Visible Human female scan, and the bladder and rectum are refitted to it. The female urethra and ovarian vessels are drawn from standard descriptions.
- The female body has no skin, body fat, breasts or external genitals.
- The lymphatic layer has nodes, spleen, thymus and tonsils. The source has no lymph vessels.
- Many small nerves, vessels, ligaments and lymph nodes were modelled by the atlas authors from references, not taken from scans.
- Names corrected here: the source's "Sigmoid colon" is shown as **Rectum** (it matches the rectum in the original scan data), and "Jejunum" as **Jejunum and ileum**. The source's finger and toe bone articles described the Greek phalanx formation; they now use the anatomical article.
- The two body types and the fat layer are **not scans**. `tools/body_types.js` works them out from the scanned body: muscles are swollen across their fibres (or fat is added around the gut), everything else is carried along with the bones held rigid, and the skin is refitted. How much each muscle grows and how thick the fat is in each region are hand-set estimates (`GROW` and `FAT` in that file). Organs keep their size, so changes such as a fatty liver or an enlarged heart are not shown.
- For learning, not medical use.

## Rebuild the data

1. Download `Z-Anatomy.zip` and `TA2.csv` from https://github.com/Z-Anatomy/Models-of-human-anatomy
2. `blender -b --factory-startup -Y Startup.blend --python tools/1_export_blend.py -- raw` (create `raw` first and put `TA2.csv` in it)
3. Download https://cdn.humanatlas.io/digital-objects/ref-organ/united-female/v1.10/assets/3d-vh-f-united.glb (375 MB) and https://cdn.humanatlas.io/digital-objects/ref-organ/pelvis-female/v1.3/assets/3d-vh-f-pelvis.glb, then `node tools/1b_pack_female.js <united.glb> <pelvis.glb> raw`
4. `node tools/body_types.js raw` (about a minute; reruns reuse what hasn't changed, using about 1.5 GB in `raw/bodies/cache`)
5. `node tools/2_build_data.js raw public/data`

`tools/catalog.js` holds layers, colours and names; `tools/facts.js` holds the quick facts. With the server running, `node tools/test.js` runs the browser checks (uses Microsoft Edge).

## Credits and licence

- Models: BodyParts3D, The Database Center for Life Science, CC BY-SA 2.1 Japan
- Models and structure: Z-Anatomy, the libre 3D atlas of anatomy, CC BY-SA 4.0
- Female pelvis and pelvic organs: Human Reference Atlas, from the Visible Human female, CC BY 4.0
- Cranial nerves and foramina: University of Dundee CAHID, CC BY 4.0
- Inner ear: University of Dundee School of Medicine, **CC BY-NC-SA 4.0**
- Kidney: Lissie Cowley, **CC BY-NC 4.0**
- Brain: Brainder; white matter: University of Washington
- Articles: Wikipedia, CC BY-SA 3.0, via Z-Anatomy
- three.js and meshoptimizer: MIT

The model data in `public/data` is therefore share-alike, and the inner ear and kidney terms rule out commercial use as it stands.
