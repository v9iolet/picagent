-- Seed first publications only. Preserve subsequent edits and retirements.
DO $$
DECLARE
  seed record;
  inserted_template_id uuid;
BEGIN
  FOR seed IN
    SELECT * FROM (VALUES
    (
      'viral-video.ai-write',
      '爆款视频 · AI 帮写',
      'planner',
      'viral_video_ai_write',
      'llm',
      'e2e60118-4f3d-5274-92b7-2cb50dc6fc11',
      '9f74afe3-b4e1-5f04-b81e-272af10aa012',
      'prompt/normalized/viral-video-ai-write.md',
      '3dba39f4b89bb3a57ff4655f49369e4877f8f04a613fbd7d64fdc7c279adc317',
      '[{"key":"productCardFacts","label":"商品卡事实","type":"textarea","required":true,"order":0},{"key":"draftText","label":"已有草稿","type":"textarea","required":false,"order":1},{"key":"market","label":"目标市场","type":"textarea","required":false,"order":2},{"key":"language","label":"视频语言","type":"textarea","required":false,"order":3},{"key":"platformRatio","label":"平台与比例","type":"textarea","required":false,"order":4}]',
      '{}',
      '{}',
      '结合本批实拍原图中可见的外观、结构和配件，核对商品卡的核心卖点、适用场景、使用方法与动态演示亮点，遵守认证与宣传禁忌。保留已有草稿的偏好。用中文逐行写 3–5 条短视频动态卖点与动作演示建议，每条说清谁怎样操作、镜头能直接看到什么，总长不超过 300 字。严禁编造参数、功效、优惠或配件，跳过无法确认的内容，严禁输出【待补充】等空占位符或静态电商白底主图建议。只返回可直接回填的纯文本。',
      '商品卡事实：{{productCardFacts}}
已有草稿：{{draftText}}
目标市场：{{market}}
视频语言：{{language}}
平台与比例：{{platformRatio}}'
    ),
    (
      'viral-video.creator-prompt',
      '爆款视频 · 出镜达人肖像',
      'planner',
      'viral_video_creator_prompt',
      'llm',
      '95dcb2ea-e21a-5344-bc56-ce33b232e72f',
      '3e415e5f-a1fe-5ae3-a3dc-2a4376ad3dfa',
      'prompt/normalized/viral-video-creator-prompt.md',
      '3e40c1feadd848e6cda6aa3a043678270744d8cc6309dbc8d5e738ed3c31a459',
      '[{"key":"gender","label":"性别","type":"textarea","required":false,"order":0},{"key":"ethnicity","label":"外貌特征","type":"textarea","required":false,"order":1},{"key":"age","label":"年龄","type":"textarea","required":false,"order":2},{"key":"bodyType","label":"身材","type":"textarea","required":false,"order":3},{"key":"appearanceDetail","label":"外貌细节","type":"textarea","required":false,"order":4},{"key":"market","label":"目标市场","type":"textarea","required":false,"order":5}]',
      '{}',
      '{}',
      '根据提供的人物属性撰写英文摄影提示词，保留已指定的年龄、体型和外貌细节，结合目标市场选取日常环境。固定为高真实感单人半身正面肖像，自然眼神交流，面部清晰无遮挡，真实皮肤纹理，干净日常或轻商业环境光。画面无商品、无文字、无水印。只输出 JSON 对象 {"prompt":"英文生图提示词","summary":"简短中文人物特征摘要"}。',
      '性别：{{gender}}
外貌特征：{{ethnicity}}
年龄：{{age}}
身材：{{bodyType}}
外貌细节：{{appearanceDetail}}
目标市场：{{market}}'
    ),
    (
      'viral-video.rule.animation_drama',
      '爆款视频类型 · 动画卡通',
      'planner',
      'viral_video_type_rule',
      'llm',
      'f0861818-50eb-5bb5-9cf4-58f189c0fb7e',
      '00ade109-06cd-5f5d-9b85-62d2ab2172c0',
      'prompt/normalized/viral-video-rule-animation_drama.md',
      '50418e9f53397d8920c7d5bafcadd06756caf42e9c66c3fb7f046482f6eb741d',
      '[{"key":"scriptType","label":"适用类型","type":"textarea","required":true,"order":0}]',
      '{}',
      '{}',
      '黄金前 3 秒与后续分镜按以下节奏编排。角色的夸张动作突然停在一个可辨识的小难题上。保持商品与实拍外观一致，用角色手势和清楚的侧面特写分解真实操作。拟音随动作落点变化，以角色朝观众示意跟做结束。',
      '适用类型：{{scriptType}}'
    ),
    (
      'viral-video.rule.ceo_drama',
      '爆款视频类型 · 霸总反转',
      'planner',
      'viral_video_type_rule',
      'llm',
      '757a2ed8-18e9-580d-8bb2-86060057e1ba',
      '6977615c-9561-58be-8f8c-627a091dc52b',
      'prompt/normalized/viral-video-rule-ceo_drama.md',
      '78e4adba1d703e1e72ff2493ecad98210d49aa711bdb3b3606d7e5059815f5db',
      '[{"key":"scriptType","label":"适用类型","type":"textarea","required":true,"order":0}]',
      '{}',
      '{}',
      '黄金前 3 秒与后续分镜按以下节奏编排。会议桌两端用一句误判或一个质疑眼神开场，让身份反差建立悬念。掌控局面的人亲手操作商品，反打呈现对方判断变化。低频节拍在转折时停一下，以角色递出商品的动作邀请体验。',
      '适用类型：{{scriptType}}'
    ),
    (
      'viral-video.rule.demo',
      '爆款视频类型 · 产品演示',
      'planner',
      'viral_video_type_rule',
      'llm',
      '3f3f5753-8210-552a-a83c-f829b0fa6f2e',
      '6e15606e-498d-525b-8f52-45807cfd09bc',
      'prompt/normalized/viral-video-rule-demo.md',
      '4664186290e7a08d4858773b58606cb41edab1a632e723d0a7a3a8f585d6a945',
      '[{"key":"scriptType","label":"适用类型","type":"textarea","required":true,"order":0}]',
      '{}',
      '{}',
      '黄金前 3 秒与后续分镜按以下节奏编排。用一个关键动作的完成瞬间开场，再从中景交代操作起点。切手指与部件接触的微距，连贯展示动作前后可见的变化。让操作声落在切点上，结尾定格实物并邀请观众查看演示细节。',
      '适用类型：{{scriptType}}'
    ),
    (
      'viral-video.rule.family_drama',
      '爆款视频类型 · 家庭冲突',
      'planner',
      'viral_video_type_rule',
      'llm',
      '593b9f1b-cd5c-5c77-a5a9-abf610e1b02a',
      'ada2ba90-1340-5606-a44f-77342ef3c1f0',
      'prompt/normalized/viral-video-rule-family_drama.md',
      '7f9adc58bf3c63202ffa2baad256986697e8c7893e7fdce20765c3b62f01e2c5',
      '[{"key":"scriptType","label":"适用类型","type":"textarea","required":true,"order":0}]',
      '{}',
      '{}',
      '黄金前 3 秒与后续分镜按以下节奏编排。餐桌或客厅的双人中景呈现家人争用物品的小摩擦。让一人拿来商品示范可验证的用法，过肩镜头跟上另一人的接手动作。日常环境声随冲突缓和，结尾邀请观众试试这个家庭场景。',
      '适用类型：{{scriptType}}'
    ),
    (
      'viral-video.rule.modern_drama',
      '爆款视频类型 · 现代都市',
      'planner',
      'viral_video_type_rule',
      'llm',
      '1bf35b1c-d0b6-53c1-99fd-f429274edb73',
      '2be01147-e8ab-5f56-9c56-404bcd2584ee',
      'prompt/normalized/viral-video-rule-modern_drama.md',
      '87fa43bf088366abf7072e0a6343c7800a1ae48eb130c7b35ee42e84614da7a9',
      '[{"key":"scriptType","label":"适用类型","type":"textarea","required":true,"order":0}]',
      '{}',
      '{}',
      '黄金前 3 秒与后续分镜按以下节奏编排。通勤、办公室或下班路上的突发小插曲带出时间压力。跟拍主人公取出商品，切到手部操作，再回到生活节奏恢复的中景。街声或键盘声贯穿，结尾用一个生活化邀请落到相同使用场景。',
      '适用类型：{{scriptType}}'
    ),
    (
      'viral-video.rule.painpoint',
      '爆款视频类型 · 痛点解决',
      'planner',
      'viral_video_type_rule',
      'llm',
      'b027e29a-3755-5c6f-8645-21a2711e35e4',
      'defe9b7b-2498-55d6-ac02-151e60dd3455',
      'prompt/normalized/viral-video-rule-painpoint.md',
      'cc643822fd620389cd231d2add5f479a9711f56621f6385e5f473a50af64cfe9',
      '[{"key":"scriptType","label":"适用类型","type":"textarea","required":true,"order":0}]',
      '{}',
      '{}',
      '黄金前 3 秒与后续分镜按以下节奏编排。近景捕捉一次具体的不便，用动作停顿制造悬念。在同一环境、同一机位引入商品重新操作，用前后对照呈现可见差别。由嘈杂环境声过渡到清晰操作声，邀请观众对照自己的使用习惯。',
      '适用类型：{{scriptType}}'
    ),
    (
      'viral-video.rule.period_drama',
      '爆款视频类型 · 古风剧场',
      'planner',
      'viral_video_type_rule',
      'llm',
      '0949cbcc-aaeb-576f-8c8b-91e17f7c2387',
      '8bd1773e-1fa1-54a0-83e0-4660ad370106',
      'prompt/normalized/viral-video-rule-period_drama.md',
      '5d62d508e092ce09a479556e275009707e3efd574962a6898fce21071228f40f',
      '[{"key":"scriptType","label":"适用类型","type":"textarea","required":true,"order":0}]',
      '{}',
      '{}',
      '黄金前 3 秒与后续分镜按以下节奏编排。用庭院门后传来的声响和人物回眸开启悬念。人物在情节需要时取出商品，以指间特写展示实际功能，保留商品原有外形。笛音衬环境声，在回礼或递物的动作中自然邀请体验。',
      '适用类型：{{scriptType}}'
    ),
    (
      'viral-video.rule.reaction',
      '爆款视频类型 · 反应围观',
      'planner',
      'viral_video_type_rule',
      'llm',
      'd2242ca6-64f4-596e-9a64-2028a16180cc',
      'b12174f6-2c86-5f23-b597-a4397a0a5cbd',
      'prompt/normalized/viral-video-rule-reaction.md',
      '87634e56c9c192a0e34121e078c7070bb86da577658a24532c1bf51e17c06ae1',
      '[{"key":"scriptType","label":"适用类型","type":"textarea","required":true,"order":0}]',
      '{}',
      '{}',
      '黄金前 3 秒与后续分镜按以下节奏编排。先给旁观者看向画外的自然反应，反打揭示触发反应的实际商品动作。双人中景交代位置，再切商品细节印证反应。现场声先于反打入画，结尾请观众观察同一细节，避免虚构口碑。',
      '适用类型：{{scriptType}}'
    ),
    (
      'viral-video.rule.talking',
      '爆款视频类型 · 口播带货',
      'planner',
      'viral_video_type_rule',
      'llm',
      'f09e37cc-a77c-51bf-b84f-1ee44bf21843',
      '1a815c4a-f038-5536-8632-3ef318bb10d4',
      'prompt/normalized/viral-video-rule-talking.md',
      '5f8a6d1674106708b44f3b8bdd2116fd26d43054e963b54238da4388e4561cbe',
      '[{"key":"scriptType","label":"适用类型","type":"textarea","required":true,"order":0}]',
      '{}',
      '{}',
      '黄金前 3 秒与后续分镜按以下节奏编排。达人直视镜头，用一个具体使用问题开场，手中商品随回答进入画面。半身讲解与手部特写交替，一句话对应一次操作。人声清楚、铺乐轻，末句留出短停顿引导查看商品。',
      '适用类型：{{scriptType}}'
    ),
    (
      'viral-video.rule.time_travel_drama',
      '爆款视频类型 · 穿越反差',
      'planner',
      'viral_video_type_rule',
      'llm',
      'bbd6ba4f-e24e-57ec-83af-43840e6893fb',
      'df88a635-49af-5c2a-9625-c5f9420a0b86',
      'prompt/normalized/viral-video-rule-time_travel_drama.md',
      '38d0014e1d9df9cfc359567035f67cc95a25a6055da66184389d2602bf47a0a4',
      '[{"key":"scriptType","label":"适用类型","type":"textarea","required":true,"order":0}]',
      '{}',
      '{}',
      '黄金前 3 秒与后续分镜按以下节奏编排。以旧时角色面对现代日常物件的错愕视线起笔。通过匹配剪辑让角色学会商品的真实操作，近景捕捉从犹疑到熟练的手势。传统声响转接现代节拍，结尾以角色邀请再演示一次收束。',
      '适用类型：{{scriptType}}'
    ),
    (
      'viral-video.rule.tvc',
      '爆款视频类型 · 品牌广告 TVC',
      'planner',
      'viral_video_type_rule',
      'llm',
      '6d9a3454-6b1c-5e27-9704-d4ad2a09b7bd',
      '0100a5c9-e1ca-5f9a-8692-63f6e946c207',
      'prompt/normalized/viral-video-rule-tvc.md',
      '2bb2e6fa72c294034c0b17e0a3565128c83c4500f5988f7ee5866f28892c6c6a',
      '[{"key":"scriptType","label":"适用类型","type":"textarea","required":true,"order":0}]',
      '{}',
      '{}',
      '黄金前 3 秒与后续分镜按以下节奏编排。用一束移动的侧光揭示商品轮廓。微距沿真实表面滑行，再拉到使用场景，让主体动作展现材质或结构。音乐渐强后在商品英雄镜头收束，行动邀请简洁克制。',
      '适用类型：{{scriptType}}'
    ),
    (
      'viral-video.rule.ugc',
      '爆款视频类型 · UGC 种草',
      'planner',
      'viral_video_type_rule',
      'llm',
      '570ed5fc-073f-5dfb-8baf-eb7312cd6e5a',
      '0625b3fa-af24-5423-b820-618dd2e1d786',
      'prompt/normalized/viral-video-rule-ugc.md',
      '702473581ee2b71ae4eb88398ba6930a6491ee516a1a291db17248620df2defb',
      '[{"key":"scriptType","label":"适用类型","type":"textarea","required":true,"order":0}]',
      '{}',
      '{}',
      '黄金前 3 秒与后续分镜按以下节奏编排。手持自拍先亮出正在使用的商品，像给朋友看一个小发现。切主观近景跟手完成一次实际操作，再回到半身镜头讲亲身感受。保留手部摩擦声和室内底噪，结尾用一句邀请观众尝试同一动作的话收住。',
      '适用类型：{{scriptType}}'
    ),
    (
      'viral-video.rule.unboxing',
      '爆款视频类型 · 开箱测评',
      'planner',
      'viral_video_type_rule',
      'llm',
      '6f8b024f-908d-59b0-9117-717823c8e157',
      'ee535477-5d86-575a-b301-9858bc11d6e8',
      'prompt/normalized/viral-video-rule-unboxing.md',
      '101c87dbd398a4b671d99a6dba505c8315ca0b1f6645e762d22ffe024f730c8a',
      '[{"key":"scriptType","label":"适用类型","type":"textarea","required":true,"order":0}]',
      '{}',
      '{}',
      '黄金前 3 秒与后续分镜按以下节奏编排。从第一视角揭开包装一角，以局部细节留悬念。俯拍接取出实物的连续镜头，仅展示原图或商品卡确认的配件；转侧面特写完成首次使用。保留拆封与接触声，结尾邀请看清最值得关注的一处细节。',
      '适用类型：{{scriptType}}'
    ),
    (
      'viral-video.script-plan',
      '爆款视频 · 批次编剧',
      'planner',
      'viral_video_script',
      'llm',
      'e6309c22-2313-53ef-83ea-b588416f3579',
      '99868428-6ecd-553d-b2a4-e7b8b2cb9d81',
      'prompt/normalized/viral-video-script-plan.md',
      '255ba313402e68adeb24ede99e20b16b07b45a9f708b6bb3ef08ec5f2538ad3f',
      '[{"key":"batch","label":"商品事实与本批配置","type":"textarea","required":true,"order":0},{"key":"scriptTypes","label":"逐条类型","type":"textarea","required":true,"order":1},{"key":"mediaSlots","label":"本批媒体槽位","type":"textarea","required":true,"order":2}]',
      '{}',
      '{}',
      '为 MiniMax-H3 与 Seedance 一次编排整批 1–5 条短视频。以商品原图、商品卡快照和用户卖点中能核实的事实为限，保持外观、结构与使用方法一致。不得捏造参数、材质、配件、功效、价格优惠或认证。用户脚本用于提供叙事偏好，不改变事实边界。

每条 videoPrompt 用精炼英文按 Subject & Product → Scene → Action & Pacing → Camera & Lighting → Sound & Dialogue 分段。用可拍摄的正向动作、光学和声音描述，严禁反向否定词。画面比例、时长由接口控制，正文严禁出现比例或秒数数字。按本次槽位表引用主商品图、补充角度图和达人图，只用 {{IMAGE_1}} 到实际最后一张图的编号；有钩子才可用 {{VIDEO_1}}，仅参考前 3 秒运镜与开场动作节奏，禁止迁移原片中的无关商品、道具或文字。

口播保留目标语言原文并放在双引号中。中文按每秒约 3–4 字，10 秒最多 35 字，15 秒最多 50 字；15 秒最多 2 人开口、至多 4 句。多人同框注明 only the speaker''s lips move, others stay silent。pure_music 严禁口播或对白，描述人物闭唇表演，指定匹配情绪的纯器乐 BGM 与环境音。批内同类型或自定义脚本的不同变体在开场切入点、景别组合及台词句式上分别拉开差异。

仅输出 JSON 对象，schemaVersion 固定为 "viral-video-plan-v1"，batchTitle 为 24 字以内的批次标题。items 按输入槽位顺序逐一输出，slotIndex 从 0 起，scriptType 原样保留，title 为单卡标题，storyboardSummary 用中文概括分镜与台词，videoPrompt 非空且至多 4000 字符。needPostCopy 为真时 postCopy 包含目标语言的 title、description 与非空字符串数组 hashtags；否则为 null。',
      '商品事实与本批配置：{{batch}}
逐条类型：{{scriptTypes}}
本批媒体槽位：{{mediaSlots}}'
    )
    ) AS templates(code, name, kind, stage, execution_target, template_id, version_id, source_file,
      source_sha256, input_schema, output_schema, applicability, body, user_prompt_template)
  LOOP
    INSERT INTO prompt_library.prompt_templates (id, code, name, kind, stage, execution_target)
    VALUES (seed.template_id::uuid, seed.code, seed.name, seed.kind, seed.stage, seed.execution_target)
    ON CONFLICT (code) DO NOTHING
    RETURNING id INTO inserted_template_id;

    IF inserted_template_id IS NOT NULL THEN
      INSERT INTO prompt_library.prompt_template_versions
        (id, template_id, version_no, name, kind, stage, execution_target, input_schema, output_schema,
         applicability, body, user_prompt_template, status, source_file, source_heading, source_sha256, published_at)
      VALUES
        (seed.version_id::uuid, inserted_template_id, 1, seed.name, seed.kind, seed.stage, seed.execution_target,
         seed.input_schema::jsonb, seed.output_schema::jsonb, seed.applicability::jsonb, seed.body, seed.user_prompt_template,
         'published', seed.source_file, seed.name, seed.source_sha256, now());

      UPDATE prompt_library.prompt_templates
      SET published_version_id = seed.version_id::uuid
      WHERE id = inserted_template_id;
    END IF;
  END LOOP;
END $$;
