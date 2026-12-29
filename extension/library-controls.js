import {anchor, el} from './ui.js';

export function choice(label,options,value,change) {
  const field = el('select');
  field.ariaLabel = label;
  for (const [key,title] of options) field.add(new Option(title,key));
  field.value = value || '';
  if (field.selectedIndex < 0) field.selectedIndex = 0;
  if (change) field.onchange = () => change(field.value);
  return field;
}
export function sources(options,current) {
  const bar = el('div','sources actions');
  for (const [key,label,href] of options) {
    const tab = anchor(label,href,'pill');
    if (key === current) tab.ariaCurrent = 'page';
    bar.append(tab);
  }
  return bar;
}
export function searchBox(label,keyword,submit) {
  const form = el('form','library-search actions');
  const field = el('input','field');
  field.type = 'search';
  field.ariaLabel = field.placeholder = label;
  field.maxLength = 100;
  field.value = keyword;
  form.onsubmit = e => { e.preventDefault(); submit(field.value.trim()); };
  form.append(field,el('button','pill','搜索'));
  return form;
}
