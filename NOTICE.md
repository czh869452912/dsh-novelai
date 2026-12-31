# 来源说明

本项目为第三方 DSH 插件，包名为 `dsh-novelai`，通过 [GitHub Releases](https://github.com/czh869452912/dsh-novelai/releases) 分发。NovelAI、DeepSeek Harness 及相关名称归各自权利人所有。

## 参考工程

- [dsh-world-engine](https://github.com/czh869452912/dsh-world-engine) 提供了 DSH Web 插件接入、对话引用、纸色和夜间界面的设计参考。项目自带的 MIT 授权文本附后。
- [autodl_minimax_h3](https://github.com/czh869452912/autodl_minimax_h3/tree/d6206de9047bb1d5fe4ecf7649adc65e17d4d7d9) 提供了图片请求字段、正负提示词预设、输入约束、图像处理及交互参考。涉及 `mobile/src/creative/novelAiProtocol.ts`、`novelAiPresets.ts`、`novelAiUsage.ts`、`novelAiUpscale.ts`、`novelAiMetadata.ts` 和相关测试。
- 离线补全使用 H3 附带的 [a1111-sd-webui-tagcomplete 词表](https://github.com/DominikDoom/a1111-sd-webui-tagcomplete/tree/4170882f90b47be130a0ff9314f663c230b9153d)。词表以 gzip 压缩后放入 `assets/tags/danbooru.csv.gz`，保留 [MIT 许可](assets/tags/LICENSE) 和[来源记录](assets/tags/source.json)。抓取日期不代表底层数据的新旧，词频也不代表 NovelAI 模型评级。补全交互参考了 H3 的 `tagCompletion.ts`。
- 下列观星台示例取自同一账号的 H3 测试资料，经过重新编码、清除元数据后用于画台演示和离线测试。保留原有权利归属，本项目未为这些素材附加新的许可。

| 本项目文件 | H3 原文件 |
| --- | --- |
| `assets/station.webp` | [full-medium.webp](https://github.com/czh869452912/autodl_minimax_h3/blob/8c611d8b7103bc79731ca967626cc70c2aa999cf/docs/evidence/2026-10-24-novelai-v5-full/full-medium.webp) |
| `assets/midnight.webp` | [full-high.webp](https://github.com/czh869452912/autodl_minimax_h3/blob/8c611d8b7103bc79731ca967626cc70c2aa999cf/docs/evidence/2026-10-24-novelai-v5-full/full-high.webp) |
| `assets/valley.webp` | [v5-curated-observatory.webp](https://github.com/czh869452912/autodl_minimax_h3/blob/a32400476fc42bcf1f46a18b985057fff83c7657/docs/fixtures/novelai/v5-curated-observatory.webp) |

界面截图由本地隔离测试生成，DSH 中的 Test 为本地模拟对话模型。图标使用 Lucide，浏览器代码包含 Zod。React 由 DSH 提供，源码版独立预览额外打包 React 和 React DOM。服务端运行依赖保留各自包内的许可证。


## dsh-world-engine

```
MIT License

Copyright (c) 2026 czh869452912 and dsh-world-engine contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Lucide

```
ISC License

Copyright (c) for portions of Lucide are held by Cole Bemis 2013-2026 as part of Feather (MIT). All other copyright (c) for Lucide are held by Lucide Contributors 2026.

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.

---

The MIT License (MIT) (for portions derived from Feather)

Copyright (c) 2013-2026 Cole Bemis

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Zod

```
MIT License

Copyright (c) 2025 Colin McDonnell

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## React / React DOM

```
MIT License

Copyright (c) Meta Platforms, Inc. and affiliates.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
