ALTER TABLE prompt_library.prompt_templates
  DROP CONSTRAINT IF EXISTS prompt_templates_stage_check,
  ADD CONSTRAINT prompt_templates_stage_check CHECK (stage IN (
    'base_refine', 'plan', 'structure_plan', 'category_prompt', 'task_image', 'reverse_prompt',
    'listing_copy', 'replica_prompt', 'product_onboarding', 'aplus_plan', 'aplus_module_rule',
    'aplus_image', 'aplus_ai_write',
    'viral_video_script', 'viral_video_type_rule', 'viral_video_ai_write', 'viral_video_creator_prompt',
    'suite_domain_rule', 'suite_ai_write'
  ));
ALTER TABLE prompt_library.prompt_template_versions
  DROP CONSTRAINT IF EXISTS prompt_template_versions_stage_check,
  ADD CONSTRAINT prompt_template_versions_stage_check CHECK (stage IN (
    'base_refine', 'plan', 'structure_plan', 'category_prompt', 'task_image', 'reverse_prompt',
    'listing_copy', 'replica_prompt', 'product_onboarding', 'aplus_plan', 'aplus_module_rule',
    'aplus_image', 'aplus_ai_write',
    'viral_video_script', 'viral_video_type_rule', 'viral_video_ai_write', 'viral_video_creator_prompt',
    'suite_domain_rule', 'suite_ai_write'
  ));


-- Seed first publications only. Preserve subsequent edits and retirements.
DO $$
DECLARE
  seed record;
  inserted_template_id uuid;
BEGIN
  FOR seed IN
    SELECT * FROM (VALUES
    (
      'suite.ai-write',
      '套图 · AI 帮写',
      'planner',
      'suite_ai_write',
      'llm',
      '920dc8a9-0411-5022-a640-1f369dfe1031',
      '33f345fc-4fe4-50df-bb6f-64e2243bdfdf',
      'prompt/normalized/suite-ai-write.md',
      '038b4f8cb32d05cb7b22ac555c27e6fc0fe25d9bb6b07887533ad579517fab2a',
      '[{"key":"inputImageIds","label":"按附图顺序排列的原图 ID","type":"textarea","required":true,"order":0},{"key":"productCardFacts","label":"商品卡事实","type":"textarea","required":false,"order":1},{"key":"platform","label":"目标平台","type":"text","required":false,"order":2},{"key":"language","label":"输出语言","type":"text","required":false,"order":3},{"key":"draftText","label":"已有卖点和场景偏好","type":"textarea","required":false,"order":4}]',
      '{"type":"object","additionalProperties":false,"required":["productName","sellingPoints","targetAudience","desiredScenes","visibleParameters"],"properties":{"productName":{"type":"string"},"sellingPoints":{"type":"array","maxItems":4,"items":{"type":"string"}},"targetAudience":{"type":"string"},"desiredScenes":{"type":"array","items":{"type":"string"}},"visibleParameters":{"type":"array","items":{"type":"string"}}}}',
      '{}',
      '根据本批商品原图和可选商品卡，按目标平台和输出语言补写简短的商品套图简报，未指定语言时使用中文。只输出一个 JSON 对象，正文总计不超过 300 字。productName 写商品名称，sellingPoints 提炼最多四条有依据的核心卖点，targetAudience 写适用人群，desiredScenes 写期望拍摄场景，visibleParameters 逐项照录原图清晰可读的参数及单位。保留已有草稿中的场景偏好，区分创作建议与商品事实。

不根据外观猜测材质成分、尺寸、功效、认证、兼容性、配件或价格。遇到冲突或缺少依据时略去相应信息，字符串用空串，列表用空数组。不得输出占位文案、Markdown 或解释。',
      '附图顺序 {{inputImageIds}}
商品卡事实 {{productCardFacts}}
目标平台 {{platform}}
输出语言 {{language}}
已有草稿 {{draftText}}'
    ),
    (
      'suite.domain.apparel',
      '套图 · 服饰鞋包视觉规则',
      'planner',
      'suite_domain_rule',
      'llm',
      '32dc17de-7aff-5f81-aedc-4ee71713b629',
      '86f22372-d52b-53ba-8b0c-8c4fa529d930',
      'prompt/normalized/suite-domain-rule-apparel.md',
      'e01e97f6880bcd554988b9de99f22c456a0d1aed3dd2fa642fe61dd0f52c25d7',
      '[]',
      '{}',
      '{"domainCode":"apparel"}',
      '用自然侧光呈现垂坠、褶皱和织物纹理，穿搭或手持遵循真实受力与尺度，不改版型。按品类选取领口走线、鞋底纹路或肩带五金做同款局部特写，不推测内里、面料成分和容量，不拉伸人体或商品比例。',
      '适用品类为服饰鞋包。仅在平台、商品事实与当前镜头允许时采用。'
    ),
    (
      'suite.domain.beauty',
      '套图 · 美妆个护视觉规则',
      'planner',
      'suite_domain_rule',
      'llm',
      '8f7e9368-1e1e-5393-99f2-75dd76d7c6fe',
      'c9d7e28e-61e5-57bd-9164-4c133380a994',
      'prompt/normalized/suite-domain-rule-beauty.md',
      'bde5ef65fe3360a74e7a6960f5424859009c8ea1cb510ad601d74ef134f3901b',
      '[]',
      '{}',
      '{"domainCode":"beauty"}',
      '用大面积柔光和细长反射勾勒瓶肩、泵头或盖缘，保持容器透光度、标签与色号。只有看得见质地时才表现膏体、珠光或液滴的真实形态。场景道具不得暗示未确认的成分，避免用皮肤前后对比暗示功效。',
      '适用品类为美妆个护。仅在平台、商品事实与当前镜头允许时采用。'
    ),
    (
      'suite.domain.electronics',
      '套图 · 3C数码视觉规则',
      'planner',
      'suite_domain_rule',
      'llm',
      '39004c52-f471-5a50-a14f-0aed1e2b936c',
      'f0ed1814-15ac-5a20-a386-d8c0f910acf7',
      'prompt/normalized/suite-domain-rule-electronics.md',
      'e3be52de2e4d87864fb1bd202a67f0d1e5fb8426b0d93aff196042694388295c',
      '[]',
      '{}',
      '{"domainCode":"electronics"}',
      '用窄幅轮廓光分离机身与背景，按原图保留磨砂、抛光或透光区域的边界。细节镜头对准有证据的接口、按键或仓体，保持数量、朝向和相对位置。参数网格只排已确认的数值，不加虚构的发光件、芯片剖面或兼容设备。',
      '适用品类为3C数码。仅在平台、商品事实与当前镜头允许时采用。'
    ),
    (
      'suite.domain.food',
      '套图 · 食品饮料视觉规则',
      'planner',
      'suite_domain_rule',
      'llm',
      'c8ee949c-9490-5d51-bdab-c7063a47d1c8',
      '221177d7-93ac-5c87-b7b7-51020c15cf48',
      'prompt/normalized/suite-domain-rule-food.md',
      '675f4f1e4ebb25257440129c8bbefd2025ef046d2989541422b5c3b2de106535',
      '[]',
      '{}',
      '{"domainCode":"food"}',
      '包装正面保持可辨，实物与包装的数量、份量和颜色一致。侧逆光呈现可见断面纹理、颗粒或饮品通透感。仅在有依据时表现冲泡、切开或盛盘状态，区分摆盘道具与实际内容物，不用额外食材暗示配方或营养价值。',
      '适用品类为食品饮料。仅在平台、商品事实与当前镜头允许时采用。'
    ),
    (
      'suite.domain.furniture',
      '套图 · 家具家装视觉规则',
      'planner',
      'suite_domain_rule',
      'llm',
      '3a850e0e-54be-559a-9613-0a6f418eaa48',
      'c32698af-009a-5044-b463-9b98e481b64e',
      'prompt/normalized/suite-domain-rule-furniture.md',
      '87aa7e570078f8826c6b3e04229c5dbe1afe1b2ba8e7d780e2aff95ebbb82b97',
      '[]',
      '{}',
      '{"domainCode":"furniture"}',
      '用平直透视和接触阴影交代占地、空间尺度与承重落点，保持腿架、扶手、柜门和抽屉的比例与连接。侧光细看木纹走向、拼缝或软包收边。室内陈设只作尺度参照，不增加套装件数，不推测内部构造或标注未经核实的尺寸。',
      '适用品类为家具家装。仅在平台、商品事实与当前镜头允许时采用。'
    ),
    (
      'suite.domain.household',
      '套图 · 百货杯壶视觉规则',
      'planner',
      'suite_domain_rule',
      'llm',
      'dd03a0d8-1e8e-5d42-8afc-1e8564cdf353',
      '136e2221-0c08-563b-a80d-670134d61e39',
      'prompt/normalized/suite-domain-rule-household.md',
      '72da1f9441518826dff1ef63da04a3c2a63dce50573b9a1ced6cdada914193c6',
      '[]',
      '{}',
      '{"domainCode":"household"}',
      '用桌面自然光表现日常握持与收纳尺度，保留开口、盖体、提手及分层结构的真实关系。特写对准接缝、边角或开合部位，分离部件与装配状态要相符。不得凭外形推算容量，或借水花、蒸汽暗示密封和保温性能。',
      '适用品类为百货杯壶。仅在平台、商品事实与当前镜头允许时采用。'
    ),
    (
      'suite.domain.seafood',
      '套图 · 生鲜海产视觉规则',
      'planner',
      'suite_domain_rule',
      'llm',
      '618d1dd2-bf21-55f5-9045-23e1825cbb44',
      '6d0e5b86-509f-548e-8e48-d0b9280a8b94',
      'prompt/normalized/suite-domain-rule-seafood.md',
      '69049a6d371e381357c10b7ada441c4de13e68fb85fd389a1ba9cd701c0d0633',
      '[]',
      '{}',
      '{"domainCode":"seafood"}',
      '先区分交付状态。鲜活类突出自然湿润光泽，冻品用冷白侧光呈现冰晶且不遮挡主体，干货用柔光近摄干燥纹理，熟制品保留原色。保持形态、数量和包装标签一致，不把冻品画成活体，不借场景暗示捕捞产地、冷链承诺或净重。',
      '适用品类为生鲜海产。仅在平台、商品事实与当前镜头允许时采用。'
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
