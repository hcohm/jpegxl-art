# Third-Party Licenses & Attribution

This project bundles prebuilt WebAssembly assets derived from open-source projects to compile and decode JPEG XL Modular prediction trees directly in the browser.

## `libjxl` (JPEG XL Reference Implementation)

- **Source:** https://github.com/libjxl/libjxl
- **License:** BSD-3-Clause
- **Used for:** `jxl_from_tree` encoder and JPEG XL decoder compiled to WebAssembly (`public/wasm/jxl.wasm`), plus specification reference for Modular prediction trees, RCT 0–41, Delta Palette, Weighted predictor, and DCT-32 Splines.

```
Copyright (c) the JPEG XL Project Authors. All rights reserved.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright notice,
   this list of conditions and the following disclaimer.
2. Redistributions in binary form must reproduce the above copyright notice,
   this list of conditions and the following disclaimer in the documentation
   and/or other materials provided with the distribution.
3. Neither the name of the copyright holder nor the names of its contributors
   may be used to endorse or promote products derived from this software
   without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"
AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE
ARE DISCLAIMED.
```

## `hjanuschka/jxl-art` (WebAssembly Build & Glue)

- **Source:** https://github.com/hjanuschka/jxl-art (served via https://www.januschka.com/jxl-art/)
- **License:** Apache-2.0
- **Assets included:**
  - `src/engine/vendor/jxl.js` (Emscripten ES module factory glue)
  - `public/wasm/jxl.wasm` (compiled `libjxl` `jxl_from_tree` + `decode` WASM module)
- **URL Sharing format:** `?zcode=` uses `pako` deflate + base64url encoding compatible with `januschka.com/jxl-art/`.

```
Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

    http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.
```
