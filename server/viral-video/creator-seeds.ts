import type { CreatorMarket } from "../../shared/viral-video-creators.js";
import type { CreatorRecord } from "./creator-record.js";

const portraits: [string, string, CreatorMarket[], string, string][] = [
  ["58000000-0000-4000-8000-000000000001", "林青", ["china"], "东亚年轻女性，齐肩深棕色直发，穿红白蓝条纹针织短袖，自然柔和光。East Asian young woman with shoulder-length dark brown straight hair in a striped knit top, soft natural daylight.", "/viral-video/creators/portrait-1.webp"],
  ["58000000-0000-4000-8000-000000000002", "Jordan", ["north_america"], "北美年轻男性，短卷发，穿靛蓝色休闲卫衣，正面微笑。North American young man with short curly hair in an indigo crew-neck sweatshirt, smiling naturally.", "/viral-video/creators/portrait-2.webp"],
  ["58000000-0000-4000-8000-000000000003", "Camille", ["europe"], "欧洲年轻女性，侧分短发，穿莓红色针织上衣，正面微笑。European young woman with short side-parted brunette hair in a berry-red knit top, smiling warmly.", "/viral-video/creators/portrait-3.webp"],
  ["58000000-0000-4000-8000-000000000004", "Ayu", ["southeast_asia", "indonesia"], "年轻女性，深棕色齐肩微卷发，穿白色衬衫，正面开朗微笑。Young woman with shoulder-length dark brown hair in a crisp white shirt, front-facing warm smile.", "/viral-video/creators/portrait-4.webp"],
  ["58000000-0000-4000-8000-000000000005", "葵", ["japan"], "东亚年轻女性，深色低扎发，穿浅卡其色极简上衣，明亮室内自然光。East Asian young woman with neatly tied dark hair in a minimalist light-taupe top, soft daylight.", "/viral-video/creators/portrait-5.webp"],
  ["58000000-0000-4000-8000-000000000006", "智允", ["korea"], "东亚年轻女性，浅金棕色齐肩直发，穿暖灰褐色圆领上衣，正面温和微笑。East Asian young woman with light blonde-brown shoulder-length straight hair in a warm taupe crew-neck top, gentle smile.", "/viral-video/creators/portrait-6.webp"],
  ["58000000-0000-4000-8000-000000000007", "Luz", ["brazil", "mexico"], "拉美年轻女性，深棕束发，穿浅杏色上衣，温暖柔和室内光线。Latin American young woman with dark brown hair tied up in a soft apricot blouse, warm indoor light.", "/viral-video/creators/portrait-7.webp"],
  ["58000000-0000-4000-8000-000000000008", "Alex", ["global_other"], "国际化年轻达人，深色短卷发，穿墨绿色纯棉圆领上衣，正面自信微笑。International young adult with short curly dark hair in a forest-green cotton crew-neck top, confident smile.", "/viral-video/creators/portrait-8.webp"],
];

export const creatorSeeds: CreatorRecord[] = portraits.map(([id, name, regionKeys, profileSummary, externalImageUrl]) => ({
  id, name, regionKeys, profileSummary, externalImageUrl, sourceKind: "system_preset", formSnapshot: null,
  isBuiltin: true, sortOrder: 0, objectKey: null, thumbnailObjectKey: null, createdAt: "2026-01-01T00:00:00.000Z",
}));
