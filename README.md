# Tsukikage

Tsukikage 在本机计算月球观测信息、模拟月面光照，并提供交互式月面地图。

光照模拟 1.8.3\
月面地图 1.3.3

[下载 Windows x64 版](https://github.com/10deg/tsukikage/releases/latest) · [准备高程数据](#模拟月面需要的高程数据) · [Windows 使用说明](service/WINDOWS-README.txt)

## 1.8.3 / 1.3.3 更新

### 界面与操作

- **光照模拟**　从工具栏可直接打开“月面点太阳高度”“生日那天的月亮”和“裸眼 3D”。多个工具窗口可以同时打开，分别折叠或置顶。月相示意图默认显示月海和风暴洋的轮廓，保存 PNG 时也会保留。
- **月面地图**　月球信息栏补充了月出、中天和月落时刻。点击带“站”或“地”的数值，可在站心与地心数据之间切换。双击地图倍率读数，可在当前位置按底图的原始像素查看细节。

### 优化裸眼 3D

在全月面框选一处地形，打开“裸眼 3D”并点击“生成”。没有选区时可直接试看哥白尼坑。选择“平行看”或“交叉看”，调整单眼图宽，让两个辅助白点重合。切换观看方式和调整图宽都无需重新生成。

程序会根据地形起伏自动选择视角差。你也可以手动调整视角差、视角高度和高程夸张倍数。开启“同步主界面时间”后，可按观测时刻的日照查看地形。导出的 PNG 图片按当前观看顺序并排显示两幅图像，保留各自的原始分辨率。

### 优化地貌标注与轮廓

- **高倍率定位**　光照模拟和月面地图共用[独立的 V5.1 校准表](web/map/crater_labels_v5_1.csv)，按可见坑缘校准了 6,261 个环形坑的显示中心。其中 6,260 个在地图上有圆形轮廓，轮廓随中心移动，半径保持不变。
- **投影修正**　局部模拟开启“投影修正”后，逐像素读取数字高程模型（DEM）中的地形高度，再回投到原图取样，减小坑名和轮廓相对地形的偏移。
- **自适应密度**　缩放时自动调整标注密度。光照模拟的全月面和局部图分别计算标注上限。手动调节后密度保持固定，点击标注设置中的“复位”恢复自动调整。

### 问题修复

- 修复地图上搜索到地貌却看不到名称的问题。即使关闭标注或隐藏了相应类别，选中的搜索结果仍会临时显示，取消选择后恢复原设置。
- 修复卫星坑名称简写影响搜索结果和详情标题的问题。地图上可以只显示字母，搜索和详情仍显示全名。
- 修复导入设置后部分选项被默认值覆盖的问题。重新打开保存的配置时，可恢复全月面的缩放倍率和平移位置。

## 主要功能

- **观测与预报**　基于 JPL DE440 或 DE441 星历，计算月球位置、月相、升落、天平动和观测事件。
- **光照模拟**　使用 LOLA 或 SLDEM2015 高程数据和可选的 LROC 纹理，模拟全月面与局部地形的光影，生成图像、动画和三维模型。
- **月面地图**　检索地貌、测量距离、查看高程剖面，并叠加经 [MoonLabeler](https://github.com/Fluorine7/MoonLabeler) 校准的月面照片。

## 衍生作品

[LunarMap static](https://github.com/10deg/LunarMap_sta) 是从 Tsukikage 衍生的轻量版月面地图。Windows x64 便携版内置全月底图和 2000–2050 年的星历，解压后即可离线浏览月面、用中英文搜索地貌、测量球面距离和查看观测信息。

## Windows 快速开始

1. 解压完整的 ZIP，保留 `Tsukikage.exe` 和同级的 `kernels/` 目录。压缩包随附 7 个默认 SPICE 内核。
2. 将一份全球高程文件（如 `ldem_64.tif`）放入 `kernels/`。需要彩色月面时再添加 `lroc_color.exr`。两者均可从 [NASA CGI Moon Kit](https://svs.gsfc.nasa.gov/4720) 下载。
3. 运行 `Tsukikage.exe`，按提示选择光照模拟、月面地图或同时启动。使用期间请保持控制台窗口打开。

没有 DEM 时可以单独启动月面地图，使用平坦底图或在地图中下载高程数据。首次加载高分辨率地形需要构建缓存，请预留时间和磁盘空间。

## 从源码安装

需要 Python 3.9 或更高版本和 Git。以下命令在 macOS 或 Linux 终端中运行。

```bash
git clone https://github.com/10deg/tsukikage.git Tsukikage
cd Tsukikage
python3 -m venv .venv
./.venv/bin/python -m pip install --upgrade "setuptools>=68" wheel
./.venv/bin/python -m pip install -e ".[full]"
```

`[full]` 包含 Pillow、timezonefinder 和 matplotlib。缺少 timezonefinder 时按经度推算时区，绘图功能需要 matplotlib。

检查安装版本：

```bash
./.venv/bin/python -c "import moonlib; print(moonlib.__version__)"
```

网页服务与 Windows 版使用相同的[高程和颜色数据](#模拟月面需要的高程数据)。计算月相、升落和天平动只需仓库随附的 SPICE 内核。

## 简单运行

**打开光照模拟**：

```bash
./.venv/bin/python web/server.py --port 8765     # 打开 http://127.0.0.1:8765/
```

**打开月面地图**：

```bash
./.venv/bin/python web/map_server.py --port 8766 # 打开 http://127.0.0.1:8766/
```

## 命令行与 Python 示例

```bash
./.venv/bin/python -m moonlib info                          # 内核与历表覆盖范围
./.venv/bin/python -m moonlib moon --at 2026-05-25T15:30:00 --language zh
./.venv/bin/python -m moonlib sunpoint --moon-lon 0 --moon-lat 0 --lat 30 --lon 120 --at 2026-05-25T15:30:00 --language zh
```

在 Python 中生成观测报告：

```python
import moonlib

site = moonlib.Observer(lat=30, lon=120)
report = moonlib.moon_report(site, "2026-05-25T15:30:00")
print(moonlib.reporting.format_moon_report(report))
```

报告包含月相、照明率、月龄、月面地球直下点，以及观测地的月升、中天和月落时刻。

## 同时启动两个服务

```bash
./.venv/bin/python -m pip install -e ".[service]"
./.venv/bin/python -m service --service both --data-dir /path/to/kernels
```

地图服务与网页客户端共用本地的内核、地貌库和高程数据，但分别监听端口，可以同时打开。
启动后会在本机 `127.0.0.1` 上开一个或多个 HTTP 服务，并打开系统默认浏览器。

## 仓库目录

| 路径 | 功能 |
|---|---|
| `src/moonlib/` | 库本身 |
| `pyproject.toml` | 安装、依赖声明、`moon` 命令行入口 |
| `kernels/` 的 7 个默认内核 | 位置、月相、升落、事件、可见性、天平动；约 51 MB，打包时作为 exe 同目录附件 |
| `web/` | 光照模拟和月面地图的页面与 HTTP 服务 |
| `service/`、`packaging/` | 本地启动器与 Windows 打包配置 |
| `tools/` | 高程数据下载、拼接工具及其依赖 |

## 模拟月面需要的高程数据

### 基础数据

光照模拟至少需要一份全球 DEM。只有高程时以灰度显示，添加颜色纹理后可呈现月面颜色。大体积栅格和 DE441 长时段历表需要另行下载。

在 [NASA SVS CGI Moon Kit](https://svs.gsfc.nasa.gov/4720) 的 Displacement 栏选择 `ldem_64.tif`（约 1.06 GB），可在 Color 栏选择 `lroc_color.exr`（约 990 MB）。这套数据的赤道高程间距约 474 米，适合全月面预览。

源码运行时，可以用环境变量指定栅格位置和缓存目录：

```bash
export MOONLIB_KERNEL_DIR=/data/spice          # 内核目录
export MOONLIB_DEM=/data/ldem_64.tif         # 高程：一个文件
export MOONLIB_ALBEDO=/data/lroc_color.exr     # 色彩：一个文件
export MOONLIB_TERRAIN_DIR=/data/moon-rasters  # 或一个目录，两个文件都从这里找
export MOONLIB_CACHE_DIR=/data/moon-cache      # 金字塔缓存写到哪（默认 <仓库>/.cache）
```

### 高分辨率地形

拍摄月面特写时，可根据目标尺度与可用空间选择更精细的高程网格。

| 产品 | 网格 | 分辨率/px | 体积 | 发布年份 | 说明 |
|---|---|---|---|---|---|
| `ldem_64.tif` | 64 ppd | 474 m | 1.0 GB | 2019 | 最低限度的一套，在 **NASA SVS CGI Moon Kit** [下载](https://svs.gsfc.nasa.gov/4720)  |
| `Lunar_LRO_LOLA_Global_LDEM_118m_Mar2014.tif` | 256 ppd | 118.5 m | 8.5 GB | 2014 | 在 **USGS** [下载](https://astrogeology.usgs.gov/search/map/moon_lro_lola_dem_118m)，下文提供脚本自动下载 |
| `ldem_512.tif` | 512 ppd | **59.2 m** | 34 GB | 2017 | PDS LOLA GDR V3.0 拼接，原始数据分块来自 [PDS](https://pds-geosciences.wustl.edu/lro/lro-l-lola-3-rdr-v1/lrolol_1xxx/data/lola_gdr/cylindrical/img/)，下文提供脚本自动下载与拼接 |
| `SLDEM2015_512.tif` | 512 ppd | **59.2 m** | 34 GB | 2015 | ±60° 内由辉夜号（Kaguya） TC 立体填缝，极区用上面的 LOLA 512 数据补全，原始数据来自[LOLA PDS Data Node](https://imbrium.mit.edu/DATA/SLDEM2015/TILES/FLOAT_IMG/)，下文提供脚本自动下载与拼接 |

**256 ppd**　运行以下命令下载 USGS 的 LOLA 全球高程数据。

```bash
./.venv/bin/python tools/fetch_lola_global.py
```

---

**512 ppd · LOLA**　脚本依次下载 16 块瓦片，写入 `kernels/ldem_512.tif`，完成一块后删除对应的临时文件。最终文件约 34 GB，支持断点续传。

```bash
./.venv/bin/python tools/fetch_lola_512.py
```

**512 ppd · SLDEM2015 + LOLA**　南北纬 60° 之间使用辉夜号地形相机的立体测量数据填补空隙，两极由 LOLA 补全。脚本下载 32 块瓦片（约 45 GB）。如果本地已有 `ldem_512.tif`，脚本会直接读取其中的极区数据，否则会补下载所需的 LOLA 数据。支持断点续传。

```bash
./.venv/bin/python tools/fetch_sldem_512.py
```


只需要一小片区域时，可以在「区域高清补片」中按当前选框下载高程数据。

---

### 高程数据源与缓存

程序按栅格的实际像素宽度选择最高分辨率的有效全球 DEM，跳过未下载完成的文件。已有低分辨率缓存不会阻止新数据生效。光照模拟分别记住手选的近景数据源和全月面金字塔，文件移走后恢复自动选择。

以 `SLDEM2015_512.tif` 为例，近景可直接读取约 59.2 米/像素的源数据。全月面默认在两个方向各缩小一半，缓存最细一级约 118.5 米/像素。首次构建约需 11 GB 额外磁盘空间，后续启动复用匹配的缓存。

仅切换近景数据源不会重建全月面。需要指定全月面数据时，可选择已有金字塔，或用「重新构建金字塔」按所选数据源重新生成。手动重建成功后会清理旧金字塔。

颜色纹理单独缓存。需要使用原始颜色分辨率时，可以运行：

```bash
./.venv/bin/python -m moonlib terrain --bake --albedo-detail 0
```

`albedo_detail=0` 是源图完整的 76 px/deg（约 0.4 km/px），缓存约 **5.4 GB**；
网页服务启动时会自动选用本地已经存在的最高精度颜色缓存。

---

## 月面地图服务

地图服务是独立于模拟器的第二个本地页面（默认 `http://127.0.0.1:8766/`）。它直接读取同一份
DEM、反照率、地貌库和月球照片工程，不需要再额外构建新数据文件。

---

## 重要说明

**已知边界**：

- 升落时刻默认使用月面上缘和标准地平折射。实际观测还会受到当地气象和地平线遮挡的影响。
- Danjon / Odeh / Yallop 判据是已发表的实测模型，作为**参考输出**提供，不参与筛选，
  其适用性随站点与观测者变化。
- 网页与 `chinese_lunar_date` 显示的是**按 GB/T 33661 算出的真实农历**（新月定朔、
  冬至定月、无中气置闰，时间为北京时间）；`lunar_day_label` 保留为旧接口，仍是月龄
  近似，与真实农历可能差一天，新代码不要再用它。

**月面数据与渲染的边界**（详见 [`kernels/README.md`](kernels/README.md)）：

- 色彩图是 Hapke 光度**归一化**的相对反射率，不是照片也不是法向反照率；其绝对值经
  人为调整，因此 `normal_albedo` 取「全球平均法向反照率」这一约定（默认 0.136，
  Lane & Irvine 1973）。**地照与日照的比值不受该约定影响**。地球/月球反照率的
  具体数值范围与文献引用见 [`ACKNOWLEDGEMENTS.md`](ACKNOWLEDGEMENTS.md) 的
  「反照率与光度参数」一节。
- 色彩图 70°N–70°S 之外是单色填补，极区因此偏灰。
- `tone="srgb"`/`"linear"` 是辐射度忠实的「拍摄」结果；由于暗面比亮面暗约 12 个星等，
  单次曝光必然看不到地照。`tone="visual"` 是**目视近似**（自适应 asinh 压缩），属感知
  重建而非辐射度测量。`sunlit` 与 `earthshine` 两个分量始终单独返回，便于自行合成。
- **月背视角**（`viewpoint="far_side"`）的相机是真实地球地心的月心对称点，取地心距；
  月背的日照是真实的，**地照来自同一颗假想地球**（相位与真实地球互补），不是真实地球
  的光穿透月球。满月时月背是夜面，只有假想地照；新月时月背全亮。
- **3D 地形切片**（`selection_tile` / 网页「3D模型」）在局部切平面里按**地面公里**建网格，
  不按经纬度：极区不会因经度线收敛而东西向压扁。顶面是地形，四周竖直、底面削平；
  STL 是毫米、z 向上的二进制文件。选框越过月缘会被拒绝；模型上限 768 采样。
- **全月面细节**取决于高程与颜色数据、缓存精度和输出尺寸。放大图像无法恢复源数据没有记录的细节。

---

Tsukikage 以 [MIT 许可](LICENSE)发布。数据出处与致谢见
[`ACKNOWLEDGEMENTS.md`](ACKNOWLEDGEMENTS.md)；内核文件清单、出处 URL 与校验方式见
[`kernels/README.md`](kernels/README.md)。
