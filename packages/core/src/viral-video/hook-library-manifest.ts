import type { HookRecord } from "@picagent/shared/viral-video-hooks";

export type HookSeed = Pick<HookRecord, "id" | "name" | "categoryCode" | "intro" | "sortOrder" |
  "techniques" | "productCategories" | "requiredFeatures" | "compatibleTypes" | "revealAtMs"> & {
  version: number;
  prompt: string;
  referenceUrl?: string;
};

function sample(seed: HookSeed) {
  const talking = seed.categoryCode === "talking_hook";
  return {
    ...seed,
    candidates: 1,
    generateAudio: talking,
    markets: talking ? ["china"] : ["china", "north_america", "europe", "japan", "southeast_asia"],
    languages: talking ? ["zh-Hans"] : [],
    speechMode: talking ? "on_camera" as const : "none" as const,
    aspectRatio: "9:16" as const,
    prompt: seed.prompt + "无品牌、无文字、无字幕、无水印。" + (talking ? "仅保留清晰的普通话同期声，不加配乐。" : "全程静音。"),
  };
}

export type HookSample = ReturnType<typeof sample>;

// revealAtMs 是计划亮相点。审核时核对实际节拍，重做已退回的样片须递增版本。
export const hookLibraryManifest: HookSample[] = [
  sample({
    id: "6dc21c35-c0ee-43bd-a829-de7839113239", version: 2, sortOrder: 10,
    categoryCode: "painpoint_strike", name: "抽屉卡住，拨开乱线亮出理线夹",
    intro: "开场抽屉拉到一半卡住，俯拍缠住滑轨的线团。前三秒从右侧递入整理工具，在画面中央分开线头，接固定线材的近景。",
    techniques: ["卡顿", "俯拍", "痛点"], productCategories: ["收纳", "数码配件"],
    requiredFeatures: ["可固定线材"], compatibleTypes: ["painpoint", "demo"], revealAtMs: 2100,
    prompt: "固定垂直俯拍，只拍浅木抽屉内部。第一帧抽屉已经半开卡住，几根散乱的白线交叉打结，挂在抽屉边，左手正拨开乱线。右手立刻从右侧把完整的亮蓝色硅胶理线夹放在画面正中央，三条平行凹槽朝上，手指松开，夹子轮廓四周留白。整段大部分时间保持夹子全貌清晰可见，拇指慢慢把一根白线压进中间的凹槽，停住。自然窗光，画面只含手、乱线和理线夹。",
  }),
  sample({
    id: "836db770-cf4b-415b-b2f9-6103eeef7401", version: 1, sortOrder: 20,
    categoryCode: "painpoint_strike", name: "拉链合不上，放进收纳袋再拉合",
    intro: "首帧衣角卡在箱口，拉链停住。前三秒同机位拍手把散衣折进中央的收纳袋，保留原有衣物数量，接拉链顺利滑过的特写。",
    techniques: ["前后对照", "固定机位"], productCategories: ["收纳", "旅行用品"],
    requiredFeatures: ["可收纳衣物"], compatibleTypes: ["painpoint", "ugc"], revealAtMs: 1900,
    prompt: "床面上的行李箱，固定俯拍。衬衣袖子伸出箱沿，拉链头被挡住。手抽回衣袖，匹配剪辑到同一件衬衣折好放入箱中央的米色网面收纳袋。手沿箱边拉合拉链，衣物数量和箱体大小保持不变。清晨漫射光。",
  }),
  sample({
    id: "558a005f-2e78-493b-a6e8-eac1ee6d027f", version: 2, sortOrder: 30,
    categoryCode: "suspense_reveal", name: "箱盖透进一线光，双手托出新品",
    intro: "开场从暗箱里仰拍一条光缝，箱盖向两边打开。前三秒双手从下方托起商品，让完整轮廓停在亮处中央，顺着上提动作接桌面展示。",
    techniques: ["开箱", "仰拍", "明暗反差"], productCategories: ["礼赠", "小家电"],
    requiredFeatures: ["双手可托起"], compatibleTypes: ["unboxing", "reaction"], revealAtMs: 2300,
    prompt: "从矮纸箱底部固定仰拍，镜头朝向明亮白墙。开场箱盖已掀开一半，一束光穿过缝隙。箱盖瞬间向两侧翻开，一双手立刻从箱底托起一盏掌心大小的淡黄球形无线小夜灯，迅速停在箱口正中央。灯的完整圆球与扁圆底座都在画面里，只占画面高度的三分之一，整个轮廓周围留出明亮空隙。随后长时间双手平稳托着整灯，缓缓向上移，灯始终不出框。柔和自然光，灯不发光。",
  }),
  sample({
    id: "45614ca7-25b3-4a78-b12a-1d1bc543d2c8", version: 1, sortOrder: 40,
    categoryCode: "suspense_reveal", name: "拉开薄纸，朦胧轮廓变成完整瓶身",
    intro: "首帧薄纸下只有模糊的商品轮廓。前三秒捏住纸角向左拉开，让商品在中央从右向左完整露出，接手指沿边缘划过的细节镜头。",
    techniques: ["遮挡揭晓", "悬念"], productCategories: ["美妆", "礼赠"],
    requiredFeatures: ["可用薄纸覆盖"], compatibleTypes: ["unboxing", "tvc"], revealAtMs: 1800,
    prompt: "浅灰桌上平放磨砂玻璃瓶，俯拍。白色半透明薄纸盖住瓶身，只能看见轮廓。手捏住左上角向左拉开，居中的淡绿色瓶身从右到左清晰显现。指尖沿瓶肩弧线轻划。侧窗光透过玻璃。",
  }),
  sample({
    id: "ed26fadf-7005-467b-829d-0cfd472a7da5", version: 2, sortOrder: 50,
    categoryCode: "product_closeup", name: "从一圈织纹拉远，看清整件针织衫",
    intro: "开场一圈织纹占满镜头。前三秒指尖轻抚纹理，镜头沿原轴拉远，整件商品在中央铺开，接手提起一角展示垂感。",
    techniques: ["微距", "拉远"], productCategories: ["服饰", "家纺"],
    requiredFeatures: ["织物纹理"], compatibleTypes: ["demo", "tvc"], revealAtMs: 2600,
    prompt: "相机垂直俯拍浅木桌。开场只有浅蓝棉线的针织纹理，指尖刷过的瞬间镜头急速拉远，立即锁定俯拍全景。一件纯色短袖针织衫完全平铺在桌上，领口、左右袖口、下摆和一圈空白桌面全部入画，领口内外都是连续的蓝色织纹，整件衣服没有领标、布标、贴纸、图案和刺绣。绝大部分画面保持全景静止，最后一只手慢慢捏起下摆一角再松手。均匀自然光，棉线纹理清晰。",
  }),
  sample({
    id: "d7c141ba-b535-4d3b-8bb7-ba6de7fc4387", version: 1, sortOrder: 60,
    categoryCode: "product_closeup", name: "旋钮转到卡位，拉远露出整机",
    intro: "首帧亮线扫过暗处的旋钮边缘。前三秒手指转动一档，卡位时镜头拉远，整机停在画心，接启动后的工作状态。",
    techniques: ["侧光", "微距", "卡点"], productCategories: ["小家电", "厨房器具"],
    requiredFeatures: ["分档旋钮"], compatibleTypes: ["demo", "tvc"], revealAtMs: 2400,
    prompt: "深色桌上的小型台扇。首帧只见金属旋钮边缘一道游走的亮线。两指把旋钮顺时针拧动一档，停住时镜头迅速后移，居中露出整台带网罩的风扇。手松开，扇叶开始转动。侧光扫过金属纹理。",
  }),
  sample({
    id: "e5fe5c3d-dba4-4b68-8749-7f097887e294", version: 2, sortOrder: 70,
    categoryCode: "scene_transition", name: "手掌向右移开，商品稳稳停在画心",
    intro: "开场手掌贴满镜头，向右抽离。前三秒镜头轻推，商品在中央完整露出，停一拍后手从侧面握住商品，接上手演示。",
    techniques: ["遮镜", "轻推"], productCategories: ["饮具", "日用品", "数码配件"],
    requiredFeatures: ["单手可握"], compatibleTypes: ["ugc", "demo"], revealAtMs: 1500,
    prompt: "单镜头，室内纯净的浅灰墙和原木桌。一只掌心紧贴镜头，开场整个画面只有掌纹。手掌立刻向右抽离，露出画面正中央一只完全透明的手工吹制玻璃水杯。杯子是圆柱形无把直筒杯，光滑的纯透明杯壁从杯口到杯底都能看见后方的木纹，整个表面只有玻璃本身，没有刻印、图案或标签。镜头轻推，保留完整杯形，停稳后手从侧面握住杯子，缓缓提起。左侧窗光，轮廓清楚。",
  }),
  sample({
    id: "e64cb5f5-6eb0-41eb-bbe3-e43d84a76d9e", version: 1, sortOrder: 80,
    categoryCode: "scene_transition", name: "顺势向右一推，商品从桌面滑进使用场景",
    intro: "首帧商品只露出左边一角。前三秒沿桌面向右推，经过前景遮挡时切到使用场景，商品沿原方向滑到中央，接实际操作。",
    techniques: ["匹配剪辑", "同向转场"], productCategories: ["办公用品", "数码配件"],
    requiredFeatures: ["可在桌面移动"], compatibleTypes: ["demo", "ugc"], revealAtMs: 2200,
    prompt: "空白展示桌的平视近景。画面左缘只探出白色鼠标的一角。手将鼠标向右推，镜头跟随，前景桌腿掠过时切到办公桌。鼠标沿相同方向滑到键盘旁的画面中央，大小和颜色保持一致。食指轻按左键。两景均用明亮散射光。",
  }),
  sample({
    id: "d3a50161-5f9e-4d5c-b610-36c7b59968f8", version: 1, sortOrder: 90,
    categoryCode: "sensory_impact", name: "小物贴近镜头，退回掌心看清真身",
    intro: "首帧低机位贴近商品一角，画面被放大的局部占满。前三秒手向后撤，商品完整落在中央掌心，借手掌交代真实大小，接翻面展示。",
    techniques: ["透视反差", "低机位"], productCategories: ["随身用品", "数码配件"],
    requiredFeatures: ["可放在掌心"], compatibleTypes: ["reaction", "ugc"], revealAtMs: 2000,
    prompt: "桌面高度的低机位，手持橙色耳机盒。弧形盒角逼近镜头，像一堵橙色墙。手沿镜头轴线后撤并摊开，在中央掌心露出完整的小盒，真实大小始终不变。手腕转动让盒盖朝上。明亮天光，焦点跟着盒子移动。",
  }),
  sample({
    id: "3642eca9-d559-42ee-9034-560b7a9c52e1", version: 1, sortOrder: 100,
    categoryCode: "sensory_impact", name: "冰块激起水花，落定露出整只杯子",
    intro: "开场冰块悬在杯口上方，杯沿占满画面。前三秒冰块入水激起水花，镜头随水珠下移并拉远，完整杯身居中，接手握杯端起。",
    techniques: ["水花", "慢动作", "拉远"], productCategories: ["饮具"],
    requiredFeatures: ["敞口", "可盛冷饮"], compatibleTypes: ["tvc", "demo"], revealAtMs: 2700,
    prompt: "蓝色台面上一只半满清水的透明直筒杯。近景杯沿上方一枚方冰刚要坠落。冰块落水，水花向上绽开，镜头跟随水珠回落并拉远，杯底和杯口完整留在中央。水面平稳后手握住杯子。逆光照亮水滴，杯沿清晰。",
  }),
  sample({
    id: "224ffbf2-57f1-4230-9595-fecdcd693f91", version: 2, sortOrder: 110,
    categoryCode: "talking_hook", name: "前倾反问梳头打结，指向解结梳",
    intro: "首帧达人握住打结的发尾，前三秒前倾急停，用中文问出具体困扰，手指引向右下方的商品。视线跟过去，接上手操作。",
    techniques: ["提问", "急停", "指物"], productCategories: ["个护", "美发"],
    requiredFeatures: ["可用于梳理头发"], compatibleTypes: ["talking", "painpoint"], revealAtMs: 2500,
    prompt: "一条未经剪辑的生活实拍原片，固定中近景。素白空墙前，长发成年女性坐在浅色梳妆台旁，右下方摆着一把纯浅蓝色宽齿梳，桌面只放梳子。她捏住打结发尾，立刻向镜头前倾停住，用普通话直接问听众梳头是不是总打结。问句只在声轨中出现，嘴唇自然同步。她随即指向右下角清晰可见的梳子，目光跟过去，缓慢握起梳柄。柔和日光，整幅画面从头到尾只有白墙、人物、桌面和梳子，无任何文字叠加。",
  }),
  sample({
    id: "02509d80-034d-406b-90d6-0baac754c15e", version: 1, sortOrder: 120,
    categoryCode: "talking_hook", name: "移走长柄伞，留下能放进小包的折叠伞",
    intro: "开场达人把两件物品举到小包旁。前三秒移走不合适的一件，把目标商品移到中央，用中文说出可见的选择理由，接放入包内的实拍。",
    techniques: ["二选一", "对照", "指物"], productCategories: ["随身用品", "旅行用品"],
    requiredFeatures: ["能放进随身包"], compatibleTypes: ["talking", "ugc"], revealAtMs: 1800,
    prompt: "玄关桌前的成年达人面对镜头。小挎包旁横着一把明显过长的长柄伞和一把收好的短折叠伞。她移走长柄伞，把折叠伞举到画面中央，说“带小包，我选这把，刚好装下。”顺手把短伞放进包里。暖色窗光，口型自然同步。",
  }),
];
