# 本地设置与月面光影事件

光照模拟的命名配置以 UTF-8 JSON 文件保存，扩展名为 `.conf`。源码版默认使用 `web/settings/`，也可通过 `--settings-dir` 指定目录。Windows 版在用户设置目录保存命名配置。

- `web/settings/default.conf` 是随程序分发的通用示例。载入配置时只更新文件中列出的控件。
- 源码版的「设为默认」将当前参数写入项目根目录的 `default.conf`。其中 `"when": "now"` 表示每次打开页面时使用当前时间。
- 设置文件可能包含观测坐标、设备参数和本地路径。分享前请检查这些内容。

## Clair-Obscur Events

[内置事件表](../../src/moonlib/data/clair_obscur.csv) 随版本更新。通过事件编辑器保存的新增和修改项写入设置目录的 `clair_obscur_user.csv`，刷新后生效。用户表可以为空或不存在。

指示点决定地图标记的位置。预报使用锚点处的太阳高度范围，或起始、结束和参考余经度。编辑时请区分这两种条件。
