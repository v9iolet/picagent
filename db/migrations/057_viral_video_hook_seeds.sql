INSERT INTO suite_workbench.viral_video_hooks
  (id, name, category_code, intro, video_source_kind, external_video_url, external_cover_url, duration_seconds, is_builtin, sort_order)
VALUES
  ('05700000-0000-4000-8000-000000000001', '手掌遮镜揭晓', 'sensory_impact', '手掌快速盖住镜头，移开时切到商品已经展开的近景，让第一帧和揭晓帧形成反差。', 'external_url', 'https://assets.mixkit.co/videos/50417/50417-720.mp4', 'https://assets.mixkit.co/videos/50417/50417-thumb-720-0.jpg', 9.1, true, 10),
  ('05700000-0000-4000-8000-000000000002', '痛点翻车瞬间对比', 'painpoint_strike', '固定机位记录一次典型使用失败，动作停在最尴尬的一帧，再从同角度接入商品演示。', 'external_url', 'https://assets.mixkit.co/videos/5601/5601-720.mp4', 'https://assets.mixkit.co/videos/5601/5601-thumb-720-0.jpg', 12, true, 20),
  ('05700000-0000-4000-8000-000000000003', '排雷淘汰反转种草', 'suspense_reveal', '俯拍桌上三个候选物，手指连续划走两件，最后停顿半拍再揭开留下的商品。', 'external_url', 'https://assets.mixkit.co/videos/23327/23327-720.mp4', 'https://assets.mixkit.co/videos/23327/23327-thumb-720-0.jpg', 9.9, true, 30),
  ('05700000-0000-4000-8000-000000000004', '急停怼脸提问', 'talking_hook', '人物从画外快步靠近，停在近景直视镜头问出一个具体使用难题，随即举起商品。', 'external_url', 'https://assets.mixkit.co/videos/4870/4870-720.mp4', 'https://assets.mixkit.co/videos/4870/4870-thumb-720-0.jpg', 9.4, true, 40),
  ('05700000-0000-4000-8000-000000000005', '指尖响拍换场', 'scene_transition', '让手指在画面中央打响，跟着节拍从杂乱台面切到收拾好的同一机位。', 'external_url', 'https://assets.mixkit.co/videos/39910/39910-720.mp4', 'https://assets.mixkit.co/videos/39910/39910-thumb-720-0.jpg', 7, true, 50),
  ('05700000-0000-4000-8000-000000000006', '微距光影开箱', 'product_closeup', '用侧光扫过包装纹理，镜头随盒盖上移，让商品的第一个细节填满画面。', 'external_url', 'https://assets.mixkit.co/videos/42122/42122-720.mp4', 'https://assets.mixkit.co/videos/42122/42122-thumb-720-0.jpg', 13.4, true, 60),
  ('05700000-0000-4000-8000-000000000007', '落物定格亮相', 'sensory_impact', '让商品从画面上沿落入掌心，在接住的一刻快速推近并定格品牌细节。', 'external_url', 'https://assets.mixkit.co/videos/41865/41865-720.mp4', 'https://assets.mixkit.co/videos/41865/41865-thumb-720-0.jpg', 13.2, true, 70),
  ('05700000-0000-4000-8000-000000000008', '双手忙乱实录', 'painpoint_strike', '第一视角拍下双手同时处理多件物品的狼狈过程，切到商品介入后的单手操作。', 'external_url', 'https://assets.mixkit.co/videos/45922/45922-720.mp4', 'https://assets.mixkit.co/videos/45922/45922-thumb-720-0.jpg', 10.8, true, 80),
  ('05700000-0000-4000-8000-000000000009', '同动作跨场接力', 'scene_transition', '在家中拿起商品，把切点卡在手臂摆动中段，再接户外相同方向的动作。', 'external_url', 'https://assets.mixkit.co/videos/40766/40766-720.mp4', 'https://assets.mixkit.co/videos/40766/40766-thumb-720-0.jpg', 11.9, true, 90)
ON CONFLICT (id) DO NOTHING;
