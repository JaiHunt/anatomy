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
| Male / Female | Change the body and keep the current body type and layer settings |
| Lean and muscular / Obese | Choose a body type for either model. Click again for the standard body |
| Peel away slider | Remove layers from the outside in |
| On / Ghost / Off | Set one layer; clicks pass through ghosted layers |
| Click a layer's name | Show that layer alone, with a faint skeleton |
| Click a part | Select it and read about it |
| Double-click, or Isolate (`I`) | View it alone, with labels |
| Pull apart | Spread the visible parts |
| `H`, `F`, `Esc`, `/`, `Ctrl+Z` | Hide, zoom to, back, search, undo |

Adding `#stomach`, `#heart`, `#left-breast`, `#vulva` and so on to the address opens that part directly.

## Limits of the model

- The atlas scans one adult male body. The **female body is not a full female scan**: `tools/female.js` reshapes every bone to average adult female proportions (`RATIO`) and fits the hip bones, sacrum and coccyx to a real female scan, then `tools/body_types.js` moves the soft tissue to follow. Muscles are thinned by hand-set estimates (`SLIM`).
- The uterus, cervix, vagina, tubes, ovaries, their ligaments and the uterine vessels come from the Visible Human female scan, and the bladder and rectum are refitted to it. The female urethra and ovarian vessels are drawn from standard descriptions.
- The female skin, hair, nails and fat are fitted to the reshaped anatomy. The obese variant uses the male model's change in pose and abdominal displacement scaled to the female frame. The chest, hips and thighs have additional estimated contours. The models share facial features and hair.
- Breast tissue and external genitalia are schematic. The gland clusters, ducts, folds and clitoris illustrate their relative positions. Small openings and individual variations are omitted. Thin or overlapping surfaces can intersect, particularly at the groin and in the lean model. See Cleveland Clinic's guides to [breast anatomy](https://my.clevelandclinic.org/health/articles/8330-breast-anatomy) and [the vulva](https://my.clevelandclinic.org/health/body/vulva) for the anatomical references.
- Search for **Left breast** or **Right breast** to see the gland and ducts through translucent breast fat. Isolate **Breast fat** to view it solid. Search for **Vulva** for the external structures.
- The lymphatic layer has nodes, spleen, thymus and tonsils. The source has no lymph vessels.
- Many small nerves, vessels, ligaments and lymph nodes were modelled by the atlas authors from references, not taken from scans.
- Names corrected here: the source's "Sigmoid colon" is shown as **Rectum** (it matches the rectum in the original scan data), and "Jejunum" as **Jejunum and ileum**. The source's finger and toe bone articles described the Greek phalanx formation; they now use the anatomical article.
- The lean and obese variants and the fat layer are estimates. For the male variants, `tools/body_types.js` starts with the scanned body. It enlarges muscles across their fibres or adds fat around the gut, carries the other tissues along with the bones held rigid, and refits the skin. How much each muscle grows and how thick the fat is in each region are hand-set estimates (`GROW` and `FAT` in that file). Organs keep their size, so changes such as a fatty liver or an enlarged heart are not shown.
- For learning, not medical use.

## Rebuild the data

Run `npm ci` to install the build tools and browser test dependencies.

1. Download `Z-Anatomy.zip` and `TA2.csv` from https://github.com/Z-Anatomy/Models-of-human-anatomy
2. `blender -b --factory-startup -Y Startup.blend --python tools/1_export_blend.py -- raw` (create `raw` first and put `TA2.csv` in it)
3. Download https://cdn.humanatlas.io/digital-objects/ref-organ/united-female/v1.10/assets/3d-vh-f-united.glb (375 MB) and https://cdn.humanatlas.io/digital-objects/ref-organ/pelvis-female/v1.3/assets/3d-vh-f-pelvis.glb, then `node tools/1b_pack_female.js <united.glb> <pelvis.glb> raw`
4. `node tools/body_types.js raw` (about a minute; reruns reuse what hasn't changed, using about 1.5 GB in `raw/bodies/cache`)
5. `node tools/2_build_data.js raw public/data`

The final pass of step 5 runs `tools/finish_female.js`. It uses matching vertices in the packed fascia, muscles, joints and skeleton to fit the outer layers, then writes the additional morph buffers and bounds. `tools/surface_parts.js` adds the female-specific surface structures, their names and quick facts.

`tools/catalog.js` holds layers, colours and names; `tools/facts.js` holds the quick facts. With the server running, `node tools/test.js` runs the browser checks (uses Microsoft Edge).

## Preview
<img width="2494" height="1135" alt="image" src="https://github.com/user-attachments/assets/6f8a9fac-9437-4d2e-9c18-e99a30b21686" />
<img width="2515" height="1183" alt="image" src="https://github.com/user-attachments/assets/5140dfbd-2967-4396-b380-937a854d0d1b" />
<img width="2502" height="1292" alt="image" src="https://github.com/user-attachments/assets/f8bd1d9f-f243-4647-a5fd-94019a352e86" />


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
