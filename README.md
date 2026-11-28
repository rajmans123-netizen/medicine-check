# Medicine Check

Scan any medicine strip or box and see, in plain words:

- **what it's used for** ("Fever, headache, body pain", "Acidity", "Allergy"…), from the generic names every Indian strip prints, so any brand works;
- **before or after food**, where that's standard;
- **if it's expired**, from the EXP date on the strip;
- **the same medicine twice** across your medicine box (e.g. two strips with paracetamol, or two NSAID painkillers).

It knows about 400 common medicines (salts), and about 300 common brand names as a fallback when the generic line is hard to read.

**It never tells you which medicine to take or how much.** It's general information, not medical advice: always follow your doctor's prescription and the leaflet, and ask your pharmacist when unsure.

Everything runs on your phone: the photo is read in the page with [tesseract.js](https://github.com/naptha/tesseract.js) and never uploaded. Your medicine box list is saved only on your phone.

Built with Claude by [Raj Tries](https://instagram.com/raj_triess). Free and open source (MIT).
