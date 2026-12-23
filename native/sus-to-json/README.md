# SusToJsonCpp

Standalone C++17 SUS to `MusicScoreMakerData` JSON converter.

Build:

```sh
cmake -S SusToJsonCpp -B /tmp/SusToJsonCpp-build
cmake --build /tmp/SusToJsonCpp-build
```

CLI:

```sh
/tmp/SusToJsonCpp-build/sus_to_json input.sus -o output.json
/tmp/SusToJsonCpp-build/sus_to_json input.sus --combo
/tmp/SusToJsonCpp-build/sus_to_json input.sus --combo-count
```

Supported options mirror the C# tool where they affect SUS import/export:
`--mirror`, `--combo`, `--combo-count`, `--combo-beat N`, `--repository`,
`--base-score-id ID`, and `--base-difficulty-id N`.

For wasm, build with Emscripten. The core API is intentionally small:
`susjson::ConvertSusToMakerJson` and `susjson::CalculateSusComboCount`.

Example wasm build:

```sh
emcmake cmake -S SusToJsonCpp -B /tmp/SusToJsonCpp-wasm
cmake --build /tmp/SusToJsonCpp-wasm --target sus_to_json_wasm
```

The wasm shim exports:

- `sus_to_json(const char* susText, int needCombo) -> char*`
- `sus_combo_count(const char* susText) -> int`
- `sus_free(char* ptr)`

The Emscripten build also exports `ccall`, `cwrap`, `UTF8ToString`,
`stringToNewUTF8`, and `_free`. Free strings returned by `sus_to_json` with
`sus_free`. If you allocate input manually with `stringToNewUTF8`, free that
input with `_free`.
