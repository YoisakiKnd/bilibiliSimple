// Only link plain video timestamps. All text stays text, never HTML.
export function timestamps(text) {
  const matches = [];
  for (const match of text.matchAll(/(?<![\d:])(?:(\d{1,2}):([0-5]\d)|(\d{1,3})):([0-5]\d)(?![\d:])/g)) {
    const [,hour,minute,total,second] = match;
    matches.push({index:match.index,label:match[0],seconds:(Number(hour)||0)*3600 + Number(minute ?? total)*60 + Number(second)});
  }
  return matches;
}

export function timedText(text,video) {
  const p = document.createElement('p');
  let start = 0;
  for (const {index,label,seconds} of timestamps(text).slice(0,100)) {
    if (seconds >= video.duration) continue;
    const seek = document.createElement('button');
    seek.className = 'time-link';
    seek.textContent = label;
    seek.title = '跳转到 ' + label;
    seek.onclick = () => {
      if (seconds < video.duration) {
        video.currentTime = seconds;
        video.scrollIntoView({block:'nearest'});
      }
    };
    p.append(text.slice(start,index),seek);
    start = index + label.length;
  }
  p.append(text.slice(start));
  return p;
}
