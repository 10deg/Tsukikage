Tsukikage 光照模拟 1.8.3 / 月面地图 1.3.3 — Windows x64（本地服务 + 浏览器）

目录结构
--------
  Tsukikage.exe        主程序
  kernels\             运行必需的附件目录（不能和 exe 分开）
    README.txt         本附件说明
    naif0012.tls ...   7 个必需 SPICE 内核
    *.tif              用户添加的月面 DEM/彩色数据

双击 Tsukikage.exe
------------------
程序会在控制台询问启动哪个服务：
  1) 光照模拟（主页面）
  2) 月面地图（含照片库）
  3) 两个都启动（默认）

选择后在本机 127.0.0.1 上启动服务，并打开系统默认浏览器；选择“全部”会打开两个
标签页。控制台窗口必须保持打开，关闭窗口或按 Ctrl+C 停止。

内核和数据
----------
程序启动时检查并加载 7 个默认 SPICE 内核。缺少文件时会列出文件名，补齐后按 Enter 重试。
光照模拟需要另加一份全球高程文件（DEM），如 ldem_64.tif 或 SLDEM2015_512.tif。
单独打开地图时可使用平坦底图，再从地图中下载高程数据。
颜色纹理可选，支持 lroc_color.exr 和 lroc_color*.tif。只有高程时显示灰度月面。

程序按实际分辨率优先选用最高精度的有效全球 DEM。光照模拟会保留手选的近景数据源和
全月面金字塔。首次使用 512 ppd 高程数据时，缓存约需 11 GB 额外空间，请等待构建完成。
后续启动会复用匹配的缓存。运行期间添加或替换地形文件后，程序会重新扫描目录。

下载 tif / exr：
  https://svs.gsfc.nasa.gov/4720

星历切换
--------
网页「模拟设置 → 数据源设置」和地图「其他设置」里可以在 DE440、DE441 与
kernels\ 目录中的自定义 .bsp 之间切换；切换后服务会自动重载内核，不需要重启。
DE441 需要 de441_part-1/2.bsp，自定义文件直接放进 kernels\ 即可出现在菜单里。

地图与照片库
------------
地图服务现在是主程序的一部分，可在启动菜单选择，也可以单独启动：
  Tsukikage.exe --service map
  Tsukikage.exe --service both
  Tsukikage.exe --map-server        （旧参数，等同 --service map）

非圆形地貌轮廓随 exe 一起打包，不需要另外下载 moon_outlines.geojson。
光照模拟和月面地图共用独立的 V5.1 环形坑标注校准表。搜索和绘制使用校准中心，
地貌资料与复制坐标保留原始经纬度。校准表不可用时自动沿用名录位置。
两页的标注密度默认随视野调整。手动调节后密度固定，点击标注复位即可恢复自动调整。
光照模拟的月球信息栏默认显示月海轮廓，可在栏内关闭或改用圆形轮廓。

地图页“照片”标签里的“修改默认目录”可以指定照片库根目录；设置保存在
%APPDATA%\Tsukikage\map_photos_dir.json，下次启动仍然生效。示例照片没有打包，
默认照片库为空。

命令行
------
  Tsukikage.exe --service both
  Tsukikage.exe --service map --no-browser
  Tsukikage.exe --download-dem        只下载全球 LOLA 118 m DEM 到 kernels\ 后退出
  Tsukikage.exe --data-dir D:\moon\raster   （高级：DEM 不放在 kernels\）
  Tsukikage.exe --port 8765 --map-port 8766
  Tsukikage.exe --kernel-dir D:\tsukikage\kernels

端口被占用时会自动向后找，控制台会打印实际地址。

没有内置 ffmpeg、timezonefinder 或示例照片
-------------------------------------------
MP4 动画需要系统 PATH 上有 ffmpeg；本地时区按经度推算，页面“时区”字段可手填。
地图照片库默认为空。

日志/设置
---------
日志：%LOCALAPPDATA%\Tsukikage\logs\service.log
设置：%APPDATA%\Tsukikage\service.json
照片目录：%APPDATA%\Tsukikage\map_photos_dir.json

程序未做代码签名/公证，Windows SmartScreen 可能提示「更多信息 → 仍要运行」。
SHA256 见 Tsukikage.exe.sha256。
