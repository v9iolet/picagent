UPDATE suite_workbench.viral_video_hooks AS hook
SET video_source_kind = 'external_url',
    external_video_url = seed.video_url,
    external_cover_url = seed.cover_url,
    duration_seconds = seed.duration
FROM (VALUES
  ('05700000-0000-4000-8000-000000000001'::uuid, 'https://assets.mixkit.co/videos/50417/50417-720.mp4', 'https://assets.mixkit.co/videos/50417/50417-thumb-720-0.jpg', 9.1),
  ('05700000-0000-4000-8000-000000000002'::uuid, 'https://assets.mixkit.co/videos/5601/5601-720.mp4', 'https://assets.mixkit.co/videos/5601/5601-thumb-720-0.jpg', 12),
  ('05700000-0000-4000-8000-000000000003'::uuid, 'https://assets.mixkit.co/videos/23327/23327-720.mp4', 'https://assets.mixkit.co/videos/23327/23327-thumb-720-0.jpg', 9.9),
  ('05700000-0000-4000-8000-000000000004'::uuid, 'https://assets.mixkit.co/videos/4870/4870-720.mp4', 'https://assets.mixkit.co/videos/4870/4870-thumb-720-0.jpg', 9.4),
  ('05700000-0000-4000-8000-000000000005'::uuid, 'https://assets.mixkit.co/videos/39910/39910-720.mp4', 'https://assets.mixkit.co/videos/39910/39910-thumb-720-0.jpg', 7),
  ('05700000-0000-4000-8000-000000000006'::uuid, 'https://assets.mixkit.co/videos/42122/42122-720.mp4', 'https://assets.mixkit.co/videos/42122/42122-thumb-720-0.jpg', 13.4),
  ('05700000-0000-4000-8000-000000000007'::uuid, 'https://assets.mixkit.co/videos/41865/41865-720.mp4', 'https://assets.mixkit.co/videos/41865/41865-thumb-720-0.jpg', 13.2),
  ('05700000-0000-4000-8000-000000000008'::uuid, 'https://assets.mixkit.co/videos/45922/45922-720.mp4', 'https://assets.mixkit.co/videos/45922/45922-thumb-720-0.jpg', 10.8),
  ('05700000-0000-4000-8000-000000000009'::uuid, 'https://assets.mixkit.co/videos/40766/40766-720.mp4', 'https://assets.mixkit.co/videos/40766/40766-thumb-720-0.jpg', 11.9)
) AS seed(id, video_url, cover_url, duration)
WHERE hook.id = seed.id AND hook.is_builtin
  AND hook.video_source_kind = 'upload' AND hook.video_object_key IS NULL AND hook.external_video_url IS NULL;

-- Match the exact 058 defaults, including spellings shipped with the original SVG portraits.
UPDATE suite_workbench.viral_video_creators AS creator
SET profile_summary = seed.summary
FROM (VALUES
  ('58000000-0000-4000-8000-000000000001'::uuid,
    ARRAY['齐肩直发，穿青绿色上衣，正面微笑。Front-facing, smiling, with straight shoulder-length hair and a teal top.'],
    '东亚年轻女性，齐肩深棕色直发，穿红白蓝条纹针织短袖，自然柔和光。East Asian young woman with shoulder-length dark brown straight hair in a striped knit top, soft natural daylight.'),
  ('58000000-0000-4000-8000-000000000002'::uuid,
    ARRAY['短卷发，穿靛蓝色上衣，正面微笑。Front-facing, smiling, with short curls and an indigo top.',
      '短卷发，穿靛蓝色上衣，正面微笑。Front-facing, smiling, with short curls and a indigo top.'],
    '北美年轻男性，短卷发，穿靛蓝色休闲卫衣，正面微笑。North American young man with short curly hair in an indigo crew-neck sweatshirt, smiling naturally.'),
  ('58000000-0000-4000-8000-000000000003'::uuid,
    ARRAY['侧分短发，穿莓红色上衣，正面微笑。Front-facing, smiling, with short side-parted hair and a berry-red top.'],
    '欧洲年轻女性，侧分短发，穿莓红色针织上衣，正面微笑。European young woman with short side-parted brunette hair in a berry-red knit top, smiling warmly.'),
  ('58000000-0000-4000-8000-000000000004'::uuid,
    ARRAY['齐肩直发，穿姜黄色上衣，正面微笑。Front-facing, smiling, with straight shoulder-length hair and an ochre top.',
      '齐肩直发，穿姜黄色上衣，正面微笑。Front-facing, smiling, with straight shoulder-length hair and a ochre top.'],
    '年轻女性，深棕色齐肩微卷发，穿白色衬衫，正面开朗微笑。Young woman with shoulder-length dark brown hair in a crisp white shirt, front-facing warm smile.'),
  ('58000000-0000-4000-8000-000000000005'::uuid,
    ARRAY['短卷发，穿雾蓝色上衣，正面微笑。Front-facing, smiling, with short curls and a dusty blue top.'],
    '东亚年轻女性，深色低扎发，穿浅卡其色极简上衣，明亮室内自然光。East Asian young woman with neatly tied dark hair in a minimalist light-taupe top, soft daylight.'),
  ('58000000-0000-4000-8000-000000000006'::uuid,
    ARRAY['侧分短发，穿紫色上衣，正面微笑。Front-facing, smiling, with short side-parted hair and a violet top.',
      '侧分短发，穿紫色色上衣，正面微笑。Front-facing, smiling, with short side-parted hair and a violet top.'],
    '东亚年轻女性，浅金棕色齐肩直发，穿暖灰褐色圆领上衣，正面温和微笑。East Asian young woman with light blonde-brown shoulder-length straight hair in a warm taupe crew-neck top, gentle smile.'),
  ('58000000-0000-4000-8000-000000000007'::uuid,
    ARRAY['齐肩直发，穿珊瑚色上衣，正面微笑。Front-facing, smiling, with straight shoulder-length hair and a coral top.'],
    '拉美年轻女性，深棕束发，穿浅杏色上衣，温暖柔和室内光线。Latin American young woman with dark brown hair tied up in a soft apricot blouse, warm indoor light.'),
  ('58000000-0000-4000-8000-000000000008'::uuid,
    ARRAY['短卷发，穿墨绿色上衣，正面微笑。Front-facing, smiling, with short curls and a forest green top.'],
    '国际化年轻达人，深色短卷发，穿墨绿色纯棉圆领上衣，正面自信微笑。International young adult with short curly dark hair in a forest-green cotton crew-neck top, confident smile.')
) AS seed(id, old_summaries, summary)
WHERE creator.id = seed.id AND creator.is_builtin AND creator.source_kind = 'system_preset'
  AND creator.profile_summary = ANY(seed.old_summaries);
