INSERT INTO suite_workbench.viral_video_creators
  (id, source_kind, name, region_keys, profile_summary, external_image_url, is_builtin, created_at)
VALUES
  ('58000000-0000-4000-8000-000000000001', 'system_preset', '林青', '["china"]', '齐肩直发，穿青绿色上衣，正面微笑。Front-facing, smiling, with straight shoulder-length hair and a teal top.', '/viral-video/creators/portrait-1.webp', true, '2026-01-01T00:00:00.000Z'),
  ('58000000-0000-4000-8000-000000000002', 'system_preset', 'Jordan', '["north_america"]', '短卷发，穿靛蓝色上衣，正面微笑。Front-facing, smiling, with short curls and an indigo top.', '/viral-video/creators/portrait-2.webp', true, '2026-01-01T00:00:00.000Z'),
  ('58000000-0000-4000-8000-000000000003', 'system_preset', 'Camille', '["europe"]', '侧分短发，穿莓红色上衣，正面微笑。Front-facing, smiling, with short side-parted hair and a berry-red top.', '/viral-video/creators/portrait-3.webp', true, '2026-01-01T00:00:00.000Z'),
  ('58000000-0000-4000-8000-000000000004', 'system_preset', 'Ayu', '["southeast_asia", "indonesia"]', '齐肩直发，穿姜黄色上衣，正面微笑。Front-facing, smiling, with straight shoulder-length hair and an ochre top.', '/viral-video/creators/portrait-4.webp', true, '2026-01-01T00:00:00.000Z'),
  ('58000000-0000-4000-8000-000000000005', 'system_preset', '葵', '["japan"]', '短卷发，穿雾蓝色上衣，正面微笑。Front-facing, smiling, with short curls and a dusty blue top.', '/viral-video/creators/portrait-5.webp', true, '2026-01-01T00:00:00.000Z'),
  ('58000000-0000-4000-8000-000000000006', 'system_preset', '智允', '["korea"]', '侧分短发，穿紫色上衣，正面微笑。Front-facing, smiling, with short side-parted hair and a violet top.', '/viral-video/creators/portrait-6.webp', true, '2026-01-01T00:00:00.000Z'),
  ('58000000-0000-4000-8000-000000000007', 'system_preset', 'Luz', '["brazil", "mexico"]', '齐肩直发，穿珊瑚色上衣，正面微笑。Front-facing, smiling, with straight shoulder-length hair and a coral top.', '/viral-video/creators/portrait-7.webp', true, '2026-01-01T00:00:00.000Z'),
  ('58000000-0000-4000-8000-000000000008', 'system_preset', 'Alex', '["global_other"]', '短卷发，穿墨绿色上衣，正面微笑。Front-facing, smiling, with short curls and a forest green top.', '/viral-video/creators/portrait-8.webp', true, '2026-01-01T00:00:00.000Z')
ON CONFLICT (id) DO NOTHING;
