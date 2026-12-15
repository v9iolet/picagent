INSERT INTO suite_workbench.viral_video_hooks (id, sort_order, category_code, name, intro, techniques, product_categories, required_features, compatible_types, reveal_at_ms, markets, languages, speech_mode, aspect_ratio, video_object_key, cover_object_key, video_source_kind, is_builtin, external_video_url, external_cover_url, width, height, duration_seconds, created_at, owner_user_id)
SELECT id, sort_order, category_code, name, intro, techniques, product_categories, required_features, compatible_types, reveal_at_ms, markets, languages, speech_mode, aspect_ratio, video_object_key, cover_object_key, video_source_kind, is_builtin, external_video_url, external_cover_url, width, height, duration_seconds, created_at, NULL
FROM jsonb_populate_recordset(NULL::suite_workbench.viral_video_hooks,
  '[
  {
    "id": "45614ca7-25b3-4a78-b12a-1d1bc543d2c8",
    "sort_order": 40,
    "category_code": "suspense_reveal",
    "name": "拉开薄纸，朦胧轮廓变成完整瓶身",
    "intro": "首帧薄纸遮住瓶肩，轮廓朦胧。前三秒捏住纸角向左抽离，让商品在中央从右向左完整露出，接手指沿边缘划过的细节镜头。",
    "techniques": [
      "遮挡揭晓",
      "悬念"
    ],
    "product_categories": [
      "美妆",
      "礼赠"
    ],
    "required_features": [
      "可用薄纸覆盖"
    ],
    "compatible_types": [
      "unboxing",
      "tvc"
    ],
    "reveal_at_ms": 1000,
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
    "video_object_key": "viral-hooks/df368ef5-5abd-43ac-bcbb-d16c280619ef/video.mp4",
    "cover_object_key": "viral-hooks/df368ef5-5abd-43ac-bcbb-d16c280619ef/cover.webp",
    "video_source_kind": "upload",
    "is_builtin": true,
    "external_video_url": null,
    "external_cover_url": null,
    "width": 768,
    "height": 1344,
    "duration_seconds": 5.167,
    "created_at": "2026-12-15T20:42:45.282Z"
  },
  {
    "id": "e5fe5c3d-dba4-4b68-8749-7f097887e294",
    "sort_order": 70,
    "category_code": "scene_transition",
    "name": "手掌向右移开，商品稳稳停在画心",
    "intro": "开场手掌贴满镜头，向右抽离。前三秒镜头轻推，商品在中央完整露出，停一拍后手从侧面握住商品，接上手演示。",
    "techniques": [
      "遮镜",
      "轻推"
    ],
    "product_categories": [
      "饮具",
      "日用品",
      "数码配件"
    ],
    "required_features": [
      "单手可握"
    ],
    "compatible_types": [
      "ugc",
      "demo"
    ],
    "reveal_at_ms": 1500,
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
    "video_object_key": "viral-hooks/1a17c93a-7046-454d-8308-dfb44bce3d95/video.mp4",
    "cover_object_key": "viral-hooks/1a17c93a-7046-454d-8308-dfb44bce3d95/cover.webp",
    "video_source_kind": "upload",
    "is_builtin": true,
    "external_video_url": null,
    "external_cover_url": null,
    "width": 768,
    "height": 1344,
    "duration_seconds": 5.167,
    "created_at": "2026-12-15T19:40:31.265Z"
  },
  {
    "id": "d3a50161-5f9e-4d5c-b610-36c7b59968f8",
    "sort_order": 90,
    "category_code": "sensory_impact",
    "name": "小物贴近镜头，退回掌心看清真身",
    "intro": "首帧低机位贴近商品一角，画面被放大的局部占满。前三秒手向后撤，商品完整落在中央掌心，借手掌交代真实大小，接翻面展示。",
    "techniques": [
      "透视反差",
      "低机位"
    ],
    "product_categories": [
      "随身用品",
      "数码配件"
    ],
    "required_features": [
      "可放在掌心"
    ],
    "compatible_types": [
      "reaction",
      "ugc"
    ],
    "reveal_at_ms": 2000,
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
    "video_object_key": "viral-hooks/129eb7b2-6dbc-42d5-b018-5bc072d0edee/video.mp4",
    "cover_object_key": "viral-hooks/129eb7b2-6dbc-42d5-b018-5bc072d0edee/cover.webp",
    "video_source_kind": "upload",
    "is_builtin": true,
    "external_video_url": null,
    "external_cover_url": null,
    "width": 768,
    "height": 1344,
    "duration_seconds": 5.167,
    "created_at": "2026-12-15T19:20:40.334Z"
  },
  {
    "id": "3642eca9-d559-42ee-9034-560b7a9c52e1",
    "sort_order": 100,
    "category_code": "sensory_impact",
    "name": "冰块激起水花，落定露出整只杯子",
    "intro": "开场冰块悬在杯口上方，杯沿占满画面。前三秒冰块入水激起水花，镜头随水珠下移并拉远，完整杯身居中，接手握杯端起。",
    "techniques": [
      "水花",
      "慢动作",
      "拉远"
    ],
    "product_categories": [
      "饮具"
    ],
    "required_features": [
      "敞口",
      "可盛冷饮"
    ],
    "compatible_types": [
      "tvc",
      "demo"
    ],
    "reveal_at_ms": 2700,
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
    "video_object_key": "viral-hooks/533ee725-e162-4bce-ab01-b1bc6548d21d/video.mp4",
    "cover_object_key": "viral-hooks/533ee725-e162-4bce-ab01-b1bc6548d21d/cover.webp",
    "video_source_kind": "upload",
    "is_builtin": true,
    "external_video_url": null,
    "external_cover_url": null,
    "width": 768,
    "height": 1344,
    "duration_seconds": 5.167,
    "created_at": "2026-12-15T20:02:14.418Z"
  },
  {
    "id": "224ffbf2-57f1-4230-9595-fecdcd693f91",
    "sort_order": 110,
    "category_code": "talking_hook",
    "name": "前倾反问梳头打结，指向解结梳",
    "intro": "首帧达人一手捏住打结的发尾，一手指向右下方的商品。前三秒前倾急停，用中文问出具体困扰，视线跟过去，接上手操作。",
    "techniques": [
      "提问",
      "急停",
      "指物"
    ],
    "product_categories": [
      "个护",
      "美发"
    ],
    "required_features": [
      "可用于梳理头发"
    ],
    "compatible_types": [
      "talking",
      "painpoint"
    ],
    "reveal_at_ms": 300,
    "markets": [
      "china"
    ],
    "languages": [
      "zh-Hans"
    ],
    "speech_mode": "on_camera",
    "aspect_ratio": "9:16",
    "video_object_key": "viral-hooks/f3b932e6-1355-4268-acf5-4bd2391fd7fa/video.mp4",
    "cover_object_key": "viral-hooks/f3b932e6-1355-4268-acf5-4bd2391fd7fa/cover.webp",
    "video_source_kind": "upload",
    "is_builtin": true,
    "external_video_url": null,
    "external_cover_url": null,
    "width": 768,
    "height": 1344,
    "duration_seconds": 5.167,
    "created_at": "2026-12-15T20:52:05.051Z"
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
  '05700000-0000-4000-8000-000000000018'
);
