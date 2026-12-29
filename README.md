# Readest English

基于 [Readest v0.12.26](https://github.com/readest/readest/tree/v0.12.26) 独立维护的英语精读工具。打开本地书籍就能阅读，查词、翻译和句法分析都可以从选中文字的菜单进入。

[下载最新版](https://github.com/YeeChak/Readest-English/releases/latest) · [使用指南](docs/ENGLISH_LEARNING_EDITION.md) · [版本进展](docs/PROGRESS.md) · [源码构建](docs/DEPLOYMENT_AND_BUILD.md) · [AGPL-3.0](LICENSE)

## 选择安装包

| 设备 | 到 Releases 下载 | 如何选词 |
| --- | --- | --- |
| Android ARM64 手机或平板 | `arm64-release-signed.apk` | 手指和笔都可以直接划动翻页。长按选词，按住拖动选段。 |
| Windows x64 | `x64-setup.exe` | 双击单词查词，拖动鼠标选段。 |

手机和平板共用一个 APK。普通横排分页阅读会根据窗口宽度调整栏数，分屏时也会重新排版。可以拖动词典和翻译浮窗，留出原文做对照。

## 用一段原文开始

1. 打开一本英文 EPUB，选中生词。可以查本地词典、听发音，或把单词加入生词本复习。
2. 选中一整句，点「翻译」查看译文，或点「句法与语法」查看主干、从句和搭配。
3. 换设备阅读时，可按需配置 WebDAV 或 S3，同步阅读进度和笔记。

本地阅读无需登录。在线翻译、AI 分析和自建同步需要配置相应服务。使用在线服务时，选中的文字和相关上下文可能发送给所选服务商。

## 获取本版源码

```sh
git clone --recurse-submodules --branch main https://github.com/YeeChak/Readest-English.git Readest
cd Readest
git -C packages/foliate-js apply ../../patches/foliate-js-reading.patch
```

复现某次发行时，把分支名换成对应的发行标签。GitHub 自动生成的源码压缩包不含子模块内容。开发环境使用 Node.js 24 和 Corepack，依赖准备和各平台构建步骤见[构建指南](docs/DEPLOYMENT_AND_BUILD.md)。

本版由 YeeChak 于 2026-12-27 整理发布，基于 [Readest 上游提交 f092542](https://github.com/readest/readest/commit/f092542f798a05fadd36b5ceda8747b5d9ed8da0) 修改。主要改动包括本地优先的阅读与同步、英语学习工具和触控交互。详见[词典及词汇数据许可](apps/readest-app/public/THIRD-PARTY-NOTICES.txt)和[上游项目说明](https://github.com/readest/readest/blob/f092542f798a05fadd36b5ceda8747b5d9ed8da0/README.md)。

## License

Readest is free software: you can redistribute it and/or modify it under the terms of the [GNU Affero General Public License](https://www.gnu.org/licenses/agpl-3.0.html) as published by the Free Software Foundation, either version 3 of the License, or (at your option) any later version. See the [LICENSE](LICENSE) file for details.

The following libraries and frameworks are used in this software:

- [foliate-js](https://github.com/johnfactotum/foliate-js), which is MIT licensed.
- [zip.js](https://github.com/gildas-lormeau/zip.js), which is licensed under the BSD-3-Clause license.
- [fflate](https://github.com/101arrowz/fflate), which is MIT licensed.
- [PDF.js](https://github.com/mozilla/pdf.js), which is licensed under Apache License 2.0.
- [daisyUI](https://github.com/saadeghi/daisyui), which is MIT licensed.
- [marked](https://github.com/markedjs/marked), which is MIT licensed.
- [next.js](https://github.com/vercel/next.js), which is MIT licensed.
- [react-icons](https://github.com/react-icons/react-icons), which has various open-source licenses.
- [react](https://github.com/facebook/react), which is MIT licensed.
- [tauri](https://github.com/tauri-apps/tauri), which is MIT licensed.

The following fonts are utilized in this software, either bundled within the application or provided through web fonts:

[Bitter](https://fonts.google.com/specimen/Bitter), [Fira Code](https://fonts.google.com/specimen/Fira+Code), [Inter](https://fonts.google.com/specimen/Inter), [Literata](https://fonts.google.com/specimen/Literata), [Merriweather](https://fonts.google.com/specimen/Merriweather), [Noto Sans](https://fonts.google.com/specimen/Noto+Sans), [Roboto](https://fonts.google.com/specimen/Roboto), [LXGW WenKai](https://github.com/lxgw/LxgwWenKai), [MiSans](https://hyperos.mi.com/font/en/), [Source Han](https://github.com/adobe-fonts/source-han-sans/), [WenQuanYi Micro Hei](http://wenq.org/wqy2/)

We would also like to thank the [Web Chinese Fonts Plan](https://chinese-font.netlify.app) for offering open-source tools that enable the use of Chinese fonts on the web.

---

<div align="center" style="color: gray;">Happy reading with Readest!</div>
