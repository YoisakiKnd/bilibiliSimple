// Navigation and settings share this registry. Group-less features live inside
// the watch page; no module startup hooks or background polling are needed.
export const features = {
  home:      {label:'推荐', group:'发现', required:true},
  live:      {label:'直播', group:'发现', hint:'直播分区、常看房间与直播播放器'},
  hot:       {label:'热门', group:'发现'},
  following: {label:'关注动态', group:'发现', hint:'关注的 UP 主投稿、图文和转发'},
  recent:    {label:'播放记录', group:'我的', hint:'本机视频、只听记录和按需读取的 B 站云端历史'},
  queue:     {label:'本地清单', group:'我的', hint:'保存书签，按加入顺序连播视频或音频'},
  later:     {label:'稍后再看', group:'我的', hint:'读取 B 站列表'},
  fav:       {label:'我的收藏', group:'我的', hint:'读取 B 站收藏夹'},
  related:   {label:'相关推荐', hint:'在播放页手动展开'},
  comments:  {label:'评论区', hint:'按需查看热门、最新和楼中楼回复'},
  interact:  {label:'账号互动', hint:'显示点赞、投币、收藏、关注和发布入口，仅手动提交'},
  captions:  {label:'字幕', hint:'按需加载当前分 P 的可用字幕'},
  danmaku:   {label:'视频弹幕', hint:'显示弹幕控制栏，首次播放默认关闭；只听时不加载'},
  listen:    {label:'只听模式', hint:'切换到独立的音频播放器'}
};

export const navigation = Object.groupBy(
  Object.keys(features).filter(key => features[key].group), key => features[key].group
);
// The saved order is partial: a new module still appears in its own group.
export function visibleNavigation({modules = {}, navOrder = [], hiddenNav = []}) {
  const hidden = new Set(Array.isArray(hiddenNav) ? hiddenNav : []);
  const order = Array.isArray(navOrder) ? navOrder : [];
  return Object.entries(navigation).map(([title, group]) => {
    const items = [...new Set([...order.filter(id => group.includes(id)), ...group])];
    return [title, items.filter(id => features[id].required || (modules[id] !== false && !hidden.has(id)))];
  }).filter(([,items]) => items.length);
}
export const pages = {
  ...Object.fromEntries(Object.values(navigation).flat().map(key => [key, features[key].label])),
  search:'搜索结果', settings:'偏好设置', watch:'视频', space:'UP 主空间', account:'我的账号'
};
