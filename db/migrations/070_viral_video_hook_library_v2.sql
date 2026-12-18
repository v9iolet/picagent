INSERT INTO suite_workbench.viral_video_hooks (id, name, category_code, intro, sort_order, techniques, product_categories, required_features, compatible_types, reveal_at_ms, markets, languages, speech_mode, aspect_ratio, video_object_key, cover_object_key, video_source_kind, is_builtin, external_video_url, external_cover_url, width, height, duration_seconds, created_at, owner_user_id)
SELECT id, name, category_code, intro, sort_order, techniques, product_categories, required_features, compatible_types, reveal_at_ms, markets, languages, speech_mode, aspect_ratio, video_object_key, cover_object_key, video_source_kind, is_builtin, external_video_url, external_cover_url, width, height, duration_seconds, created_at, NULL
FROM jsonb_populate_recordset(NULL::suite_workbench.viral_video_hooks,
  '[
  {
    "id": "87512e5b-80d6-4c5a-a2ac-e76b2c969b9e",
    "name": "裸眼3D巨幕跨屏甩盒，街角真手一把接住",
    "category_code": "sensory_impact",
    "intro": "开场仰拍都市街角弧形裸眼3D巨幕，屏内模特晃动手中高定礼盒并突然探身朝镜头外用力抛甩。前三秒礼盒冲破屏幕黑边飞入现实空间，前景真手啪地一把接稳翻正展示，接开盒实测。",
    "sort_order": 10,
    "techniques": [
      "裸眼3D",
      "跨屏抛接",
      "虚实破界"
    ],
    "product_categories": [
      "美妆礼盒",
      "数码潮品",
      "香水个护",
      "包装零食"
    ],
    "required_features": [
      "单手可握盒体或瓶身"
    ],
    "compatible_types": [
      "tvc",
      "unboxing",
      "ugc"
    ],
    "reveal_at_ms": 500,
    "markets": [
      "china",
      "north_america",
      "europe",
      "japan",
      "southeast_asia"
    ],
    "languages": [],
    "speech_mode": "none",
    "aspect_ratio": "9:16",
    "video_object_key": "viral-hooks/5af37add-dee1-4dcb-bac0-49992f7adaa8/video.mp4",
    "cover_object_key": "viral-hooks/5af37add-dee1-4dcb-bac0-49992f7adaa8/cover.webp",
    "video_source_kind": "upload",
    "is_builtin": true,
    "external_video_url": null,
    "external_cover_url": null,
    "width": 1080,
    "height": 1920,
    "duration_seconds": 5.056,
    "created_at": "2026-12-18T04:30:00.000Z"
  },
  {
    "id": "436b8344-200d-4b53-81cc-35fe10b433a8",
    "name": "太空俯冲穿云变焦，街拍达人递杯入镜",
    "category_code": "sensory_impact",
    "intro": "开场从太空地球弧线高速俯冲穿云，顺运动轴线无缝衔接到街头潮人手持随行杯。前三秒穿云落点由人物抬臂将吸管杯推至前景定格，适合饮具、户外潮品与数码开场。",
    "sort_order": 15,
    "techniques": [
      "高空穿云",
      "连续变焦",
      "递物定格"
    ],
    "product_categories": [
      "潮流水杯饮具",
      "户外装备",
      "数码潮品"
    ],
    "required_features": [
      "单手可握持展示"
    ],
    "compatible_types": [
      "tvc",
      "ugc",
      "demo"
    ],
    "reveal_at_ms": 1600,
    "markets": [
      "china",
      "north_america",
      "europe",
      "japan",
      "southeast_asia"
    ],
    "languages": [],
    "speech_mode": "none",
    "aspect_ratio": "9:16",
    "video_object_key": "viral-hooks/36caee29-34cb-4d23-a865-5cb90a8dde02/video.mp4",
    "cover_object_key": "viral-hooks/36caee29-34cb-4d23-a865-5cb90a8dde02/cover.webp",
    "video_source_kind": "upload",
    "is_builtin": true,
    "external_video_url": null,
    "external_cover_url": null,
    "width": 720,
    "height": 1280,
    "duration_seconds": 4.064,
    "created_at": "2026-12-18T04:30:00.000Z"
  },
  {
    "id": "3ab1eef7-6dac-4aeb-beb2-81dab7c00ce3",
    "name": "高空海岸穿云俯冲，落定阳光沙滩产品",
    "category_code": "sensory_impact",
    "intro": "开场高空俯瞰蔚蓝海岸线，顺高光急速穿云俯冲直抵阳光沙滩。前三秒海浪拍岸声渐清、视线锁定椰影下的防晒软管与墨镜，用场景纵深瞬间交代防晒度假用途。",
    "sort_order": 20,
    "techniques": [
      "无限变焦",
      "高空俯冲",
      "场景落点"
    ],
    "product_categories": [
      "防晒护肤",
      "墨镜配饰",
      "度假穿搭",
      "酒水饮料"
    ],
    "required_features": [
      "适合户外或桌面静物摆放"
    ],
    "compatible_types": [
      "tvc",
      "demo",
      "ugc"
    ],
    "reveal_at_ms": 2800,
    "markets": [
      "china",
      "north_america",
      "europe",
      "japan",
      "southeast_asia"
    ],
    "languages": [],
    "speech_mode": "none",
    "aspect_ratio": "9:16",
    "video_object_key": "viral-hooks/e3bcdb6f-0eed-404c-b8f9-6950d49c622e/video.mp4",
    "cover_object_key": "viral-hooks/e3bcdb6f-0eed-404c-b8f9-6950d49c622e/cover.webp",
    "video_source_kind": "upload",
    "is_builtin": true,
    "external_video_url": null,
    "external_cover_url": null,
    "width": 720,
    "height": 1280,
    "duration_seconds": 5.834,
    "created_at": "2026-12-18T04:30:00.000Z"
  },
  {
    "id": "55db3548-9ccd-4bc3-ad2b-b75d4db046a5",
    "name": "洗完衣服闷汗味难闻，三连切直击漂洗痛点",
    "category_code": "painpoint_strike",
    "intro": "首帧双手提衣领贴鼻闻味皱眉吐槽，紧接连切阴天晾衣与满盆残留泡沫。前三秒用嗅觉嫌弃、阴雨天和漂不净三处连续生活痛点建立强烈共鸣，自然引出洗护清洁方案。",
    "sort_order": 30,
    "techniques": [
      "痛点三连切",
      "反问吐槽",
      "生活共鸣"
    ],
    "product_categories": [
      "家清洗衣",
      "衣物除味",
      "卫浴清洁",
      "烘干除湿"
    ],
    "required_features": [
      "解决异味或清洁残留问题"
    ],
    "compatible_types": [
      "painpoint",
      "talking",
      "ugc"
    ],
    "reveal_at_ms": 2200,
    "markets": [
      "china"
    ],
    "languages": [
      "zh-Hans"
    ],
    "speech_mode": "voiceover",
    "aspect_ratio": "9:16",
    "video_object_key": "viral-hooks/84e5b8cb-143b-4839-9d02-c1bef6186daa/video.mp4",
    "cover_object_key": "viral-hooks/84e5b8cb-143b-4839-9d02-c1bef6186daa/cover.webp",
    "video_source_kind": "upload",
    "is_builtin": true,
    "external_video_url": null,
    "external_cover_url": null,
    "width": 720,
    "height": 1280,
    "duration_seconds": 5.959,
    "created_at": "2026-12-18T04:30:00.000Z"
  },
  {
    "id": "00f733c5-9599-454b-9f78-ff010c4af45c",
    "name": "掌心枕头掉发三连击，淋液亮瓶化解焦虑",
    "category_code": "painpoint_strike",
    "intro": "首帧摊开湿掌掉发，快切枕头散落发丝与手指拨开发缝，密集旁白直戳掉发焦虑。前三秒完成三处症状举证后切入头皮淋液与持瓶亮相，适合洗护防脱与个护种草。",
    "sort_order": 35,
    "techniques": [
      "症状连击",
      "快切举证",
      "痛点转方案"
    ],
    "product_categories": [
      "防脱洗护",
      "头皮精华",
      "个护美妆",
      "健康养护"
    ],
    "required_features": [
      "液体或泵瓶涂抹护理单品"
    ],
    "compatible_types": [
      "painpoint",
      "demo",
      "talking"
    ],
    "reveal_at_ms": 2800,
    "markets": [
      "china"
    ],
    "languages": [
      "zh-Hans"
    ],
    "speech_mode": "voiceover",
    "aspect_ratio": "9:16",
    "video_object_key": "viral-hooks/238d478d-79fd-4c38-acd2-a7d25e0c8834/video.mp4",
    "cover_object_key": "viral-hooks/238d478d-79fd-4c38-acd2-a7d25e0c8834/cover.webp",
    "video_source_kind": "upload",
    "is_builtin": true,
    "external_video_url": null,
    "external_cover_url": null,
    "width": 720,
    "height": 1280,
    "duration_seconds": 5.959,
    "created_at": "2026-12-18T04:30:00.000Z"
  },
  {
    "id": "db6d4b45-cdea-4357-bec1-cc6b92e8dbbf",
    "name": "电量跌破半格抓狂提问，同位秒换充电宝",
    "category_code": "painpoint_strike",
    "intro": "首帧女生紧盯手机噘嘴将半格电量屏怼向镜头发问，精准戳中出门电量焦虑。前三秒同机位跳切把手机直接换成掌心小巧充电宝并竖指邀评互动，拉高评论率与停留。",
    "sort_order": 40,
    "techniques": [
      "痛点提问",
      "同位换物",
      "评论互动"
    ],
    "product_categories": [
      "充电宝数码",
      "手机配件",
      "车载快充",
      "便携电子"
    ],
    "required_features": [
      "单手可握数码便携品"
    ],
    "compatible_types": [
      "painpoint",
      "talking",
      "ugc"
    ],
    "reveal_at_ms": 3000,
    "markets": [
      "china"
    ],
    "languages": [
      "zh-Hans"
    ],
    "speech_mode": "on_camera",
    "aspect_ratio": "9:16",
    "video_object_key": "viral-hooks/fb57adce-e565-487f-8535-762dd3e11d59/video.mp4",
    "cover_object_key": "viral-hooks/fb57adce-e565-487f-8535-762dd3e11d59/cover.webp",
    "video_source_kind": "upload",
    "is_builtin": true,
    "external_video_url": null,
    "external_cover_url": null,
    "width": 720,
    "height": 1280,
    "duration_seconds": 5.056,
    "created_at": "2026-12-18T04:30:00.000Z"
  },
  {
    "id": "e3dd0835-5200-4726-8393-8788ededdd4a",
    "name": "众人围拍高耸黑布倒数，掀开竟是迷你小灯",
    "category_code": "suspense_reveal",
    "intro": "开场多人举手机围住桌面高耸黑布，主持人拉长节拍神秘倒数三二一。前三秒一把掀开巨布露出底下已亮灯的撞色迷你小台灯，全场齐声惊叹，用体型反差拉满好奇。",
    "sort_order": 50,
    "techniques": [
      "倒数揭幕",
      "巨罩藏小品",
      "围观惊叹"
    ],
    "product_categories": [
      "创意灯具",
      "迷你小家电",
      "桌面潮玩",
      "数码单品"
    ],
    "required_features": [
      "体积小巧造型精致"
    ],
    "compatible_types": [
      "reaction",
      "unboxing",
      "modern_drama"
    ],
    "reveal_at_ms": 2800,
    "markets": [
      "china"
    ],
    "languages": [
      "zh-Hans"
    ],
    "speech_mode": "on_camera",
    "aspect_ratio": "9:16",
    "video_object_key": "viral-hooks/5f17f6d6-e365-4dc0-92a4-86449b5a677b/video.mp4",
    "cover_object_key": "viral-hooks/5f17f6d6-e365-4dc0-92a4-86449b5a677b/cover.webp",
    "video_source_kind": "upload",
    "is_builtin": true,
    "external_video_url": null,
    "external_cover_url": null,
    "width": 720,
    "height": 1280,
    "duration_seconds": 4.096,
    "created_at": "2026-12-18T04:30:00.000Z"
  },
  {
    "id": "1f9dba21-1472-4908-87d2-0b6ca7696efa",
    "name": "隔霜透红影悬念开场，手套擦出透亮礼盒",
    "category_code": "suspense_reveal",
    "intro": "首帧厚重冰霜玻璃后隐约透出一抹神秘红色轮廓，白手套入画来回擦拭冰霜。前三秒伴随沙沙擦窗声逐步擦出透明视窗，暖光下的精致礼盒清晰显露，适合礼赠开箱。",
    "sort_order": 55,
    "techniques": [
      "擦霜揭秘",
      "视窗聚焦",
      "ASMR音效"
    ],
    "product_categories": [
      "彩妆礼盒",
      "护肤套装",
      "节日礼赠",
      "香薰蜡烛"
    ],
    "required_features": [
      "色彩鲜明的盒装或瓶装品"
    ],
    "compatible_types": [
      "unboxing",
      "tvc",
      "demo"
    ],
    "reveal_at_ms": 1300,
    "markets": [
      "china",
      "north_america",
      "europe",
      "japan",
      "southeast_asia"
    ],
    "languages": [],
    "speech_mode": "none",
    "aspect_ratio": "9:16",
    "video_object_key": "viral-hooks/42528995-5a13-46a0-a752-6cb8e930081f/video.mp4",
    "cover_object_key": "viral-hooks/42528995-5a13-46a0-a752-6cb8e930081f/cover.webp",
    "video_source_kind": "upload",
    "is_builtin": true,
    "external_video_url": null,
    "external_cover_url": null,
    "width": 720,
    "height": 1280,
    "duration_seconds": 4.096,
    "created_at": "2026-12-18T04:30:00.000Z"
  },
  {
    "id": "f318ceb7-0bcc-49e3-b95b-86dd7f786a07",
    "name": "手掌贴镜撤开喊停，俯身神秘亮出新装备",
    "category_code": "suspense_reveal",
    "intro": "首帧手掌严密遮住镜头，干脆撤掌露出男生前倾凑近低声招呼观众看过来。前三秒顺着人物神秘眼神从桌面下方稳稳提起三头剃须刀亮向画心，用两次悬念留人。",
    "sort_order": 60,
    "techniques": [
      "遮镜揭晓",
      "凑近招呼",
      "提物亮相"
    ],
    "product_categories": [
      "剃须理容",
      "数码潮玩",
      "男士个护",
      "工具配件"
    ],
    "required_features": [
      "单手可提握展示轮廓"
    ],
    "compatible_types": [
      "talking",
      "ugc",
      "unboxing"
    ],
    "reveal_at_ms": 2700,
    "markets": [
      "china"
    ],
    "languages": [
      "zh-Hans"
    ],
    "speech_mode": "on_camera",
    "aspect_ratio": "9:16",
    "video_object_key": "viral-hooks/dce79033-21b2-4aca-aa2d-8a2036ec07e1/video.mp4",
    "cover_object_key": "viral-hooks/dce79033-21b2-4aca-aa2d-8a2036ec07e1/cover.webp",
    "video_source_kind": "upload",
    "is_builtin": true,
    "external_video_url": null,
    "external_cover_url": null,
    "width": 720,
    "height": 1280,
    "duration_seconds": 4.096,
    "created_at": "2026-12-18T04:30:00.000Z"
  },
  {
    "id": "1706abde-8f83-4b84-8e7e-aba978ff8cb9",
    "name": "严肃劝退拌饭辣酱，切热饭浇油回脸偷舀第二勺",
    "category_code": "talking_hook",
    "intro": "首帧达人举着商品板脸严肃警告千万别买。前三秒硬切滚烫白饭特写浇下满满一勺红油拌开，再切回人脸边说停不下来边忍不住偷舀第二勺，用嘴硬手诚实的喜剧反差瞬间种草。",
    "sort_order": 70,
    "techniques": [
      "反向劝退",
      "嘴硬手诚实",
      "三镜硬切"
    ],
    "product_categories": [
      "食品调味",
      "零食冲饮",
      "美妆个护",
      "家居消耗品"
    ],
    "required_features": [
      "可挖取或涂抹倾倒展示内容物"
    ],
    "compatible_types": [
      "talking",
      "ugc",
      "modern_drama"
    ],
    "reveal_at_ms": 200,
    "markets": [
      "china"
    ],
    "languages": [
      "zh-Hans"
    ],
    "speech_mode": "on_camera",
    "aspect_ratio": "9:16",
    "video_object_key": "viral-hooks/b707bf2e-23bf-4679-b2f0-a5846f20bc9c/video.mp4",
    "cover_object_key": "viral-hooks/b707bf2e-23bf-4679-b2f0-a5846f20bc9c/cover.webp",
    "video_source_kind": "upload",
    "is_builtin": true,
    "external_video_url": null,
    "external_cover_url": null,
    "width": 1080,
    "height": 1920,
    "duration_seconds": 5.056,
    "created_at": "2026-12-18T04:30:00.000Z"
  },
  {
    "id": "d13e2d17-b389-4f4b-9944-0e537b611db5",
    "name": "客厅深处飞奔急停怼脸，高能量悬念喊停",
    "category_code": "talking_hook",
    "intro": "开场女生从客厅纵深处一路小跑冲向镜头，一秒内急停怼脸双手摊开高声宣布发现神仙好物。前三秒用强运动纵深与高亢饱满的情绪口播死死锁住划屏，无缝衔接任意实测。",
    "sort_order": 75,
    "techniques": [
      "奔跑急停",
      "怼脸高能口播",
      "强悬念留白"
    ],
    "product_categories": [
      "全品类通用",
      "新奇特好物",
      "家居神器",
      "美妆数码"
    ],
    "required_features": [
      "具备直观演示亮点的单品"
    ],
    "compatible_types": [
      "talking",
      "ugc",
      "reaction"
    ],
    "reveal_at_ms": 1000,
    "markets": [
      "china"
    ],
    "languages": [
      "zh-Hans"
    ],
    "speech_mode": "on_camera",
    "aspect_ratio": "9:16",
    "video_object_key": "viral-hooks/6d676d10-29c3-4dd9-8e5a-98aa4aeca8ca/video.mp4",
    "cover_object_key": "viral-hooks/6d676d10-29c3-4dd9-8e5a-98aa4aeca8ca/cover.webp",
    "video_source_kind": "upload",
    "is_builtin": true,
    "external_video_url": null,
    "external_cover_url": null,
    "width": 720,
    "height": 1280,
    "duration_seconds": 5.056,
    "created_at": "2026-12-18T04:30:00.000Z"
  },
  {
    "id": "39769c77-711e-43af-8526-5524cb3aa1f4",
    "name": "抱机直指常见使用误区，认知反差建立专业感",
    "category_code": "talking_hook",
    "intro": "首帧女生双手稳托白色家电贴近胸前，开口直接推翻“水加越满越好”的普遍常识误区。前三秒用“其实大错特错”制造强烈认知反差并点出细菌隐患，适合家电功能科普种草。",
    "sort_order": 80,
    "techniques": [
      "认知反差",
      "误区纠偏",
      "持物科普"
    ],
    "product_categories": [
      "生活小家电",
      "加湿净化",
      "母婴电器",
      "个护健康"
    ],
    "required_features": [
      "有使用技巧或功能差异的产品"
    ],
    "compatible_types": [
      "talking",
      "painpoint",
      "demo"
    ],
    "reveal_at_ms": 200,
    "markets": [
      "china"
    ],
    "languages": [
      "zh-Hans"
    ],
    "speech_mode": "on_camera",
    "aspect_ratio": "9:16",
    "video_object_key": "viral-hooks/65cfc25d-f5d6-458a-bcde-627a465c59cd/video.mp4",
    "cover_object_key": "viral-hooks/65cfc25d-f5d6-458a-bcde-627a465c59cd/cover.webp",
    "video_source_kind": "upload",
    "is_builtin": true,
    "external_video_url": null,
    "external_cover_url": null,
    "width": 720,
    "height": 1280,
    "duration_seconds": 5.067,
    "created_at": "2026-12-18T04:30:00.000Z"
  },
  {
    "id": "6a509e91-8e92-4f1f-8e93-2db2fa31a000",
    "name": "天降好物飞入怀中，接稳愣神半秒顺势开讲",
    "category_code": "scene_transition",
    "intro": "开场男生空手站在市集前，一只带盖奶锅突然呼啸飞入画中被他双手本能接稳。前三秒他低头打量锅具愣神半秒后无奈挑眉说“好吧，看来要聊聊它了”，临场喜剧感极强。",
    "sort_order": 90,
    "techniques": [
      "飞物入怀",
      "被迫营业",
      "冷幽默反应"
    ],
    "product_categories": [
      "餐厨锅具",
      "小家电",
      "运动装备",
      "日用百货"
    ],
    "required_features": [
      "双手可稳接的实体器物"
    ],
    "compatible_types": [
      "ugc",
      "talking",
      "modern_drama"
    ],
    "reveal_at_ms": 400,
    "markets": [
      "china"
    ],
    "languages": [
      "zh-Hans"
    ],
    "speech_mode": "on_camera",
    "aspect_ratio": "9:16",
    "video_object_key": "viral-hooks/f774db60-12ff-4866-9942-57b914e22a16/video.mp4",
    "cover_object_key": "viral-hooks/f774db60-12ff-4866-9942-57b914e22a16/cover.webp",
    "video_source_kind": "upload",
    "is_builtin": true,
    "external_video_url": null,
    "external_cover_url": null,
    "width": 720,
    "height": 1280,
    "duration_seconds": 5.056,
    "created_at": "2026-12-18T04:30:00.000Z"
  },
  {
    "id": "14948ee4-37fd-4656-a801-98fc03c36093",
    "name": "手掌两次遮镜丝滑换场，三空间无缝衔接招呼",
    "category_code": "scene_transition",
    "intro": "开场木墙前女生伸掌盖满镜头，移开瞬间已切换至阳光林荫道，再次挥掌又无缝切入通透落地窗室内微笑问好。前三秒完成三次空间穿越，适合穿搭出行与多场景产品切入。",
    "sort_order": 95,
    "techniques": [
      "遮镜转场",
      "三景连穿",
      "元气问好"
    ],
    "product_categories": [
      "男女穿搭",
      "鞋包配饰",
      "便携随行",
      "防晒美妆"
    ],
    "required_features": [
      "跨室内外多场景使用的单品"
    ],
    "compatible_types": [
      "ugc",
      "talking",
      "tvc"
    ],
    "reveal_at_ms": 1100,
    "markets": [
      "china"
    ],
    "languages": [
      "zh-Hans"
    ],
    "speech_mode": "on_camera",
    "aspect_ratio": "9:16",
    "video_object_key": "viral-hooks/7ab84dc6-fc5a-45f1-ba21-5f9030b584e3/video.mp4",
    "cover_object_key": "viral-hooks/7ab84dc6-fc5a-45f1-ba21-5f9030b584e3/cover.webp",
    "video_source_kind": "upload",
    "is_builtin": true,
    "external_video_url": null,
    "external_cover_url": null,
    "width": 720,
    "height": 1280,
    "duration_seconds": 4.567,
    "created_at": "2026-12-18T04:30:00.000Z"
  },
  {
    "id": "ef1b1701-3ca9-4bd6-83c7-fee77c4be1a2",
    "name": "饮料泼挡风玻璃急甩镜，摇下侧窗反转热情荐品",
    "category_code": "scene_transition",
    "intro": "首帧主驾第一视角见路人端杯转身，饮料突然哗地泼满前挡风玻璃！前三秒镜头急甩向右侧车窗并降下玻璃，本以为要起冲突，窗外女生却灿烂俯身亮出粉色小方盒热情安利。",
    "sort_order": 100,
    "techniques": [
      "冲突误会反转",
      "第一视角甩镜",
      "降窗亮品"
    ],
    "product_categories": [
      "车载好物",
      "便携充电宝",
      "随身香氛",
      "潮流数码"
    ],
    "required_features": [
      "单手可举到窗边的小巧单品"
    ],
    "compatible_types": [
      "modern_drama",
      "reaction",
      "ugc"
    ],
    "reveal_at_ms": 3000,
    "markets": [
      "china"
    ],
    "languages": [
      "zh-Hans"
    ],
    "speech_mode": "on_camera",
    "aspect_ratio": "9:16",
    "video_object_key": "viral-hooks/b81bc086-73fe-46d8-8146-c03ba894ae74/video.mp4",
    "cover_object_key": "viral-hooks/b81bc086-73fe-46d8-8146-c03ba894ae74/cover.webp",
    "video_source_kind": "upload",
    "is_builtin": true,
    "external_video_url": null,
    "external_cover_url": null,
    "width": 720,
    "height": 1280,
    "duration_seconds": 4.064,
    "created_at": "2026-12-18T04:30:00.000Z"
  },
  {
    "id": "69e55a4f-7dff-49c7-aa44-7096e8e7159f",
    "name": "高颜值奶锅滑入木桌喊停，指尖轻触盖钮晒做工",
    "category_code": "product_closeup",
    "intro": "首帧粉色长柄奶锅从木桌右侧顺滑送入落稳，女生一声“等一下”配合高颜值赞叹瞬间叫停观众。前三秒视线顺手柄自然滑向同色锅盖提钮并伸指轻触，靠温润光影凸显质感。",
    "sort_order": 110,
    "techniques": [
      "喊停种草",
      "滑入定格",
      "指尖触感"
    ],
    "product_categories": [
      "餐厨锅具",
      "高颜值水杯",
      "桌面小家电",
      "家居器皿"
    ],
    "required_features": [
      "外观配色讨喜的桌面器物"
    ],
    "compatible_types": [
      "demo",
      "talking",
      "ugc"
    ],
    "reveal_at_ms": 200,
    "markets": [
      "china"
    ],
    "languages": [
      "zh-Hans"
    ],
    "speech_mode": "voiceover",
    "aspect_ratio": "9:16",
    "video_object_key": "viral-hooks/2f193eb8-9bc9-49a6-b732-b4676d97b2a4/video.mp4",
    "cover_object_key": "viral-hooks/2f193eb8-9bc9-49a6-b732-b4676d97b2a4/cover.webp",
    "video_source_kind": "upload",
    "is_builtin": true,
    "external_video_url": null,
    "external_cover_url": null,
    "width": 720,
    "height": 1280,
    "duration_seconds": 4.096,
    "created_at": "2026-12-18T04:30:00.000Z"
  },
  {
    "id": "9fbac121-e099-4b77-a099-a111fcc20a79",
    "name": "推锅抚木钮掀盖四切巡礼，紧凑旁白拉满抢购感",
    "category_code": "product_closeup",
    "intro": "首帧双手将奶黄双耳锅推入画心，随后连切指尖轻划木质盖钮、俯视提盖展示洁净内胆与低侧角合盖。前三秒用四镜微距把器物做工看透，配合急促稀缺旁白催生下单冲动。",
    "sort_order": 115,
    "techniques": [
      "四镜微距巡礼",
      "开合验做工",
      "紧迫感旁白"
    ],
    "product_categories": [
      "餐厨锅具",
      "收纳器皿",
      "精品家电",
      "礼盒套装"
    ],
    "required_features": [
      "有开盖或局部材质细节的产品"
    ],
    "compatible_types": [
      "demo",
      "tvc",
      "talking"
    ],
    "reveal_at_ms": 200,
    "markets": [
      "china"
    ],
    "languages": [
      "zh-Hans"
    ],
    "speech_mode": "voiceover",
    "aspect_ratio": "9:16",
    "video_object_key": "viral-hooks/e1de9add-bdc6-4989-bb4b-547b70d91908/video.mp4",
    "cover_object_key": "viral-hooks/e1de9add-bdc6-4989-bb4b-547b70d91908/cover.webp",
    "video_source_kind": "upload",
    "is_builtin": true,
    "external_video_url": null,
    "external_cover_url": null,
    "width": 720,
    "height": 1280,
    "duration_seconds": 4.096,
    "created_at": "2026-12-18T04:30:00.000Z"
  },
  {
    "id": "f319f894-3f02-43e2-b56b-668d3a030da3",
    "name": "趣味鱼眼敲镜打招呼，切中景双手提包晒挂饰",
    "category_code": "product_closeup",
    "intro": "首帧复古圆形鱼眼镜头里女生凑近伸指笃笃敲击镜面，拉近门外窥视般的亲密互动感。前三秒切回正常焦段清晰中景，双手拎起复古棕色手提包让毛绒挂饰自然轻晃展示皮质。",
    "sort_order": 120,
    "techniques": [
      "鱼眼敲镜",
      "焦段反差",
      "拎包展示"
    ],
    "product_categories": [
      "箱包皮具",
      "毛绒挂饰",
      "服饰穿搭",
      "潮流配饰"
    ],
    "required_features": [
      "可手提或带挂饰纹理的单品"
    ],
    "compatible_types": [
      "ugc",
      "talking",
      "demo"
    ],
    "reveal_at_ms": 2350,
    "markets": [
      "china"
    ],
    "languages": [
      "zh-Hans"
    ],
    "speech_mode": "on_camera",
    "aspect_ratio": "9:16",
    "video_object_key": "viral-hooks/4e610e94-17c1-4613-8a2c-36c4d81d16c7/video.mp4",
    "cover_object_key": "viral-hooks/4e610e94-17c1-4613-8a2c-36c4d81d16c7/cover.webp",
    "video_source_kind": "upload",
    "is_builtin": true,
    "external_video_url": null,
    "external_cover_url": null,
    "width": 1080,
    "height": 1920,
    "duration_seconds": 4.067,
    "created_at": "2026-12-18T04:30:00.000Z"
  }
]'::jsonb)
ON CONFLICT (id) DO NOTHING;

DELETE FROM suite_workbench.viral_video_hooks
WHERE is_builtin = true AND owner_user_id IS NULL AND id IN (
  '05700000-0000-4000-8000-000000000001',
  '05700000-0000-4000-8000-000000000002',
  '05700000-0000-4000-8000-000000000003',
  '05700000-0000-4000-8000-000000000004',
  '05700000-0000-4000-8000-000000000005',
  '05700000-0000-4000-8000-000000000006',
  '05700000-0000-4000-8000-000000000007',
  '05700000-0000-4000-8000-000000000008',
  '05700000-0000-4000-8000-000000000009',
  '05700000-0000-4000-8000-000000000010',
  '05700000-0000-4000-8000-000000000011',
  '05700000-0000-4000-8000-000000000012',
  '05700000-0000-4000-8000-000000000013',
  '05700000-0000-4000-8000-000000000014',
  '05700000-0000-4000-8000-000000000015',
  '05700000-0000-4000-8000-000000000016',
  '05700000-0000-4000-8000-000000000017',
  '05700000-0000-4000-8000-000000000018',
  '45614ca7-25b3-4a78-b12a-1d1bc543d2c8',
  'e5fe5c3d-dba4-4b68-8749-7f097887e294',
  'd3a50161-5f9e-4d5c-b610-36c7b59968f8',
  '3642eca9-d559-42ee-9034-560b7a9c52e1',
  '224ffbf2-57f1-4230-9595-fecdcd693f91'
);
