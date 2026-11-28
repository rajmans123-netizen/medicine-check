# Medicine Check

Scan any medicine strip or box and see, in plain words:

- **what it's used for** ("Fever, headache, body pain", "Acidity", "Allergy"…), from the generic names every Indian strip prints, so any brand works;
- **before or after food**, where that's standard;
- **if it's expired**, from the EXP date on the strip;
- **the same medicine twice** across your medicine box (e.g. two strips with paracetamol, or two NSAID painkillers).

It knows about 400 common medicines (salts), and about 300 common brand names as a fallback when the generic line is hard to read.

**It never tells you which medicine to take or how much.** It's general information, not medical advice: always follow your doctor's prescription and the leaflet, and ask your pharmacist when unsure.

Everything runs on your phone: the photo is read in the page with [PaddleOCR](https://github.com/PaddlePaddle/PaddleOCR) (PP-OCRv4 detection + English recognition, ONNX versions from [paddle-ocr-onnx-models](https://www.npmjs.com/package/paddle-ocr-onnx-models)) on [ONNX Runtime Web](https://onnxruntime.ai/), and never uploaded. It finds text at any angle and colour, so sideways ingredient lines, white-on-blue brand names and the inkjet EXP print on foil all read. The first scan downloads the reader (about 15 MB, once). [tesseract.js](https://github.com/naptha/tesseract.js) is a fallback for phones that can't run it. Your medicine box list is saved only on your phone.

Built with Claude by [Raj Tries](https://instagram.com/raj_triess). Free and open source (MIT).
