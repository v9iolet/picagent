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
    id: "6dc21c35-c0ee-43bd-a829-de7839113239", version: 3, sortOrder: 10,
    categoryCode: "painpoint_strike", name: "抽屉卡住，拨开乱线亮出理线夹",
    intro: "开场抽屉拉到一半卡住，俯拍缠住滑轨的线团。前三秒从右侧递入整理工具，在画面中央分开线头，接固定线材的近景。",
    techniques: ["卡顿", "俯拍", "痛点"], productCategories: ["收纳", "数码配件"],
    requiredFeatures: ["可固定线材"], compatibleTypes: ["painpoint", "demo"], revealAtMs: 950,
    prompt: "垂直俯拍半开卡住的浅木抽屉。开场两根细软的白色电线在左上方明显交叉缠绕，挂住抽屉边。手向左拨开乱线，瞬间露出正中央完整的纯蓝色哑光硅胶理线夹，夹子平贴木板，左右两道直槽都从上到下贯通，开口朝上。两根线的中段已经分别沿着两道槽的正上方竖直排好，两端都延伸出夹子。固定近景中，食指先把左边这根向下压进左槽，再把右边这根压进右槽。每根线都沿槽连续可见，线不能穿过夹体。手移开，停在两线平行卡好的画面。画面任何表面都没有文字、字母、数字、标志、标签或字幕。",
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
    id: "558a005f-2e78-493b-a6e8-eac1ee6d027f", version: 3, sortOrder: 30,
    categoryCode: "suspense_reveal", name: "箱盖透进一线光，双手托出新品",
    intro: "开场从暗箱里仰拍一条光缝，箱盖向两边打开。前三秒双手从下方托起商品，让完整轮廓停在亮处中央，顺着上提动作接桌面展示。",
    techniques: ["开箱", "仰拍", "明暗反差"], productCategories: ["礼赠", "小家电"],
    requiredFeatures: ["双手可托起"], compatibleTypes: ["unboxing", "reaction"], revealAtMs: 1800,
    prompt: "从极浅的素色牛皮纸箱内低机位固定仰拍，只看见浅褐色空白纸板内壁和明亮的纯白墙。箱盖内外是一整片素牛皮纸，所有箱面完全空白。开场盖子已半开，一条光缝下露出纯白色小圆球。两片盖子立即向外翻开，一双手已经托在球底，马上往上轻抬。转眼间，一盏小巧的乳白色哑光无线球形灯连着扁圆底座完整离开箱口，稳稳停在画面中央，四周留白。后半段双手平稳托住整灯，暖光透过球面，镜头不动。画面任何表面都没有文字、字母、数字、标志、标签或字幕。",
  }),
  sample({
    id: "45614ca7-25b3-4a78-b12a-1d1bc543d2c8", version: 2, sortOrder: 40,
    categoryCode: "suspense_reveal", name: "拉开薄纸，朦胧轮廓变成完整瓶身",
    intro: "首帧薄纸遮住瓶肩，轮廓朦胧。前三秒捏住纸角向左抽离，让商品在中央从右向左完整露出，接手指沿边缘划过的细节镜头。",
    techniques: ["遮挡揭晓", "悬念"], productCategories: ["美妆", "礼赠"],
    requiredFeatures: ["可用薄纸覆盖"], compatibleTypes: ["unboxing", "tvc"], revealAtMs: 1000,
    prompt: "固定俯拍浅色空桌，唯一的物品是手工吹制的透明玻璃空瓶，圆润瓶肩，短颈，敞口，瓶身通体纯透明无色，只有透亮的玻璃和背后的木纹。瓶子平放在画心，四周留白。首帧只有一道很窄的半透明白色薄纸横过瓶肩，瓶口和瓶底已经完全露出。一只手捏着纸角，立即向左一抽，纸条瞬间离开画面，整个瓶肩透亮清晰。整瓶此后始终完整居中。指尖沿瓶肩弧线慢慢轻划，侧窗光穿过玻璃。画面任何表面都没有文字、字母、数字、标志、标签或字幕。",
  }),
  sample({
    id: "ed26fadf-7005-467b-829d-0cfd472a7da5", version: 4, sortOrder: 50,
    categoryCode: "product_closeup", name: "从一圈织纹拉远，看清整件针织衫",
    intro: "开场一圈织纹占满镜头。前三秒指尖轻抚纹理，立即切到同轴俯拍全景，内折的袖口和下摆完整入画，接手提起一角展示垂感。",
    techniques: ["微距", "拉远"], productCategories: ["服饰", "家纺"],
    requiredFeatures: ["织物纹理"], compatibleTypes: ["demo", "tvc"], revealAtMs: 1250,
    prompt: "两个景别，硬切一次。第一个镜头是极近的微距特写：浅蓝棉线织成的圆领罗纹铺满整个屏幕，每个线圈都清晰可见。画面中只有放大的蓝色领口织纹，一根指尖快速划过。指尖划过的瞬间立刻切换到第二个镜头，正上方远距离俯拍。浅木桌中央完整平铺着同一件纯浅蓝针织短袖，两只短袖向内折在胸前，纯色无领标、无印花，衣服仅占画幅宽度一半，四边露出一圈宽阔空桌面。长时间保持整件衣服全景，最后手指轻提下摆再松开。柔和均匀的窗光。画面任何表面都没有文字、字母、数字、标志、标签或字幕。",
  }),
  sample({
    id: "d7c141ba-b535-4d3b-8bb7-ba6de7fc4387", version: 2, sortOrder: 60,
    categoryCode: "product_closeup", name: "旋钮转到卡位，拉远露出整机",
    intro: "首帧亮线扫过暗处的旋钮边缘。前三秒手指转动一档，卡位时镜头拉远，整机停在画心，接启动后的工作状态。",
    techniques: ["侧光", "微距", "卡点"], productCategories: ["小家电", "厨房器具"],
    requiredFeatures: ["分档旋钮"], compatibleTypes: ["demo", "tvc"], revealAtMs: 1750,
    prompt: "纯浅灰墙前空桌上只有一台小巧的纯薄荷绿色哑光塑料桌面风扇。网罩由均匀细辐条组成，中央是同色光滑小圆片。底座仅一个同色圆旋钮，光洁素面，网罩和按键全空白，无刻度。开场近景一线侧光扫过旋钮，两指已经捏住它，立刻顺时针转动一档并松开。卡位瞬间镜头快速拉远，转眼间圆网罩、短支架和整个底座都在画面中央，四边留足空白。余下时间保持固定全景，扇叶在网罩内转动。画面任何表面都没有文字、字母、数字、标志、标签或字幕。",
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
    id: "224ffbf2-57f1-4230-9595-fecdcd693f91", version: 3, sortOrder: 110,
    categoryCode: "talking_hook", name: "前倾反问梳头打结，指向解结梳",
    intro: "首帧达人一手捏住打结的发尾，一手指向右下方的商品。前三秒前倾急停，用中文问出具体困扰，视线跟过去，接上手操作。",
    techniques: ["提问", "急停", "指物"], productCategories: ["个护", "美发"],
    requiredFeatures: ["可用于梳理头发"], compatibleTypes: ["talking", "painpoint"], revealAtMs: 300,
    prompt: "原生相机直拍，柔和日光，纯白墙和空白木桌前，一位长发成年女性面向镜头。首帧她的右手捏住一小撮打结的发尾，左手食指已经竖直向下指着桌面右下方的梳柄，指尖几乎碰到梳柄。唯一的道具是一把纯浅蓝色哑光塑料宽齿梳，从第一帧起整把梳子都清楚入画。她保持这个指向姿势，立即前倾停住，直视镜头，用普通话问梳头是不是总打结，一口气问完，问句只在声音里。她低头看着梳子，左手自然握起梳柄。单一固定中近景，口型同步，原片无叠字。画面任何表面都没有文字、字母、数字、标志、标签或字幕。",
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
