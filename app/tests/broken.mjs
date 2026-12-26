// 화면에서 깨진 곳을 찾는다. 브라우저 안에서 돈다.
/** 화면 밖으로 나간 것, 잘려서 못 읽는 단추, 흐려서 안 읽히는 글자 */
export const broken = () => {
  const found = [];
  const seen = (one) => { const box = one.getBoundingClientRect(); return box.width > 0 && box.height > 0 && getComputedStyle(one).visibility !== 'hidden' && !one.closest('.sr'); };
  const name = (one) => `${one.tagName.toLowerCase()}${one.className && typeof one.className === 'string' ? `.${one.className.split(' ')[0]}` : ''} "${(one.innerText ?? '').trim().slice(0, 24)}"`;
  const light = (color) => { const [r, g, b] = color.match(/[\d.]+/g).map((value) => { const part = value / 255; return part <= .03928 ? part / 12.92 : ((part + .055) / 1.055) ** 2.4; }); return .2126 * r + .7152 * g + .0722 * b; };
  const under = (one) => { for (let at = one; at; at = at.parentElement) { const style = getComputedStyle(at); if (style.backgroundImage !== 'none') return undefined; const parts = style.backgroundColor.match(/[\d.]+/g); if (parts.length === 3 || Number(parts[3]) === 1) return style.backgroundColor; if (Number(parts[3]) > 0) return undefined; } return 'rgb(255,255,255)'; };
  const cut = (one) => { for (let at = one.parentElement; at; at = at.parentElement) if (getComputedStyle(at).overflowX !== 'visible') return at !== document.body && at.getBoundingClientRect().right <= innerWidth + 1; return false; };
  if (document.documentElement.scrollWidth > innerWidth + 1) found.push('화면이 옆으로 밀림');
  for (const one of document.querySelectorAll('body *')) {
    if (!seen(one)) continue;
    const box = one.getBoundingClientRect();
    if (box.right > innerWidth + 1 && !one.closest('svg') && !cut(one)) found.push(`오른쪽으로 나감: ${name(one)}`);
    if (one.matches('button, .btn') && one.scrollWidth > one.clientWidth + 2 && getComputedStyle(one).textOverflow !== 'ellipsis') found.push(`단추 글자가 넘침: ${name(one)}`);
    if (![...one.childNodes].some((node) => node.nodeType === 3 && node.data.trim()) || one.disabled || one.closest('[disabled]')) continue;
    if (parseFloat(getComputedStyle(one).fontSize) < 12) found.push(`글자가 너무 작음: ${name(one)}`);
    for (let at = one; at; at = at.parentElement) if (Number(getComputedStyle(at).opacity) < .7) { found.push(`글자가 반투명해서 흐림: ${name(one)}`); break; }
    const back = under(one);
    if (!back) continue;
    const [a, b] = [light(getComputedStyle(one).color), light(back)].sort((x, y) => y - x);
    if ((a + .05) / (b + .05) < 4.5) found.push(`글자가 흐림(${((a + .05) / (b + .05)).toFixed(1)}): ${name(one)}`);
  }
  return [...new Set(found)].slice(0, 6);
};
