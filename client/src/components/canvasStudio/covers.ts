// Пять обложек. Рисунок зависит только от номера, без пользовательского ввода.
function art(k: number) {
  const uid = "grain",
    m = k % 5;
  let seed = 101 + m * 93;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const [sky, far, mid, ink, sun] = [
    ["#edbd7b", "#c67749", "#864533", "#241f21", "#ffecad"],
    ["#9bbab2", "#668f89", "#365b5d", "#122e32", "#f3fa65"],
    ["#e3ce9e", "#bc8464", "#904438", "#2e2322", "#faeabf"],
    ["#c4c49b", "#979974", "#555f4a", "#202f2e", "#fff4ba"],
    ["#98a9be", "#747f97", "#424c69", "#191f37", "#ffe1a3"],
  ][m];
  const path = (d: string, c = ink, extra = "") => '<path d="' + d + '" fill="' + c + '" ' + extra + "/>",
    stroke = (d: string, c = ink, w = 1.6) => path(d, "none", 'stroke="' + c + '" stroke-width="' + w + '"'),
    rect = (x: number, y: number, w: number, h: number, c = ink) =>
      '<rect x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '" fill="' + c + '"/>',
    circle = (x: number, y: number, r: number, c: string) =>
      '<circle cx="' + x + '" cy="' + y + '" r="' + r + '" fill="' + c + '"/>';
  const group = (x: number, y: number, s: number, a: string) =>
    '<g transform="translate(' + x + " " + y + ") scale(" + s + ')">' + a + "</g>";
  const pine = (x: number, y: number, h: number, c: string) =>
    group(
      x,
      y,
      h / 100,
      path(
        "M0 -100l-5 24 3-2-9 20 5-2-10 20 7-3-13 22 9-4-12 17 23-5v13h4v-13l21 6-10-19 6 3-12-22 8 4-10-21 6 3-9-20 4 2z",
        c,
      ),
    );
  let a = rect(0, 0, 500, 230, sky) + circle(m === 1 ? 334 : 306, 90, m === 2 ? 76 : 60, sun);
  for (let i = 0; i < 35; i++)
    a += rect(rand() * 500, rand() * 135, rand() * 115, 0.3 + rand() * 1.8, i % 3 ? sky : sun);
  for (let j = 0; j < 3; j++) {
    const col = [far, mid, ink][j];
    let d = "M-10 245";
    for (let x = -10; x < 530; x += 6) {
      let y =
        79 + j * 42 + Math.sin(x / 47 + j * 3) * 18 + Math.sin(x / 24) * 6 + rand() * 6 + Math.min(x, 500 - x) * 0.12;
      d += "L" + x + " " + Math.round(y);
      if (j > 0 && rand() > 0.21) a += pine(x, y + 15, Math.round(22 + rand() * (j === 1 ? 34 : 49)), col);
    }
    a += path(d + "V245Z", col);
  }
  if (m === 1) {
    a += stroke("M92 159L226 70M100 160L232 74M252 65L432 143", ink, 3);
    a +=
      path("M166 204l51-135h15L193 204zm88-131h10l20 130h-14z") +
      path("M207 60l39-19 32 12v30h-71z") +
      path("M197 63l48-27 44 14-1 5-42-11-46 25z");
    for (let i = 0; i < 4; i++) {
      let y = 82 + i * 29,
        x = 225 - i * 10;
      a += stroke(
        "M" + x + " " + y + "H" + (255 + i * 6) + "L" + (x - 10) + " " + (y + 29) + "L" + (255 + i * 6) + " " + y,
        ink,
        4,
      );
    }
    for (let x = 215; x < 274; x += 9) a += rect(x, 64, 5, 11, x > 252 ? mid : sun);
    a += path("M274 170v-36l37-20 46 16v65h-86zM300 156l95-4v49H300z") + stroke("M264 139l47-27 52 17", ink, 6);
    for (let x = 288; x < 350; x += 11) a += rect(x, 142, 6, 9, sky);
    a += stroke("M134 201v-85m-19 10h38m-32 6h27m-13-7q45 38 94-35", ink, 3);
    a += path("M0 176Q126 188 230 179T500 183v55H0z") + path("M117 232L247 180h7L154 232zm182 0-33-52h6l58 52z", far);
    for (let i = 0; i < 8; i++)
      a += stroke("M" + (232 - i * i * 2.7) + " " + (183 + i * i) + "h" + (49 + i * i * 4.5), mid, 2);
  } else if (m === 2) {
    a += path("M0 190L130 136l30 19 25-32 64 44 78-49 95 64 78-46v94H0z");
    a += group(
      250,
      0,
      1,
      path("M-34 195V87h-7V77h8L-11 38 0 3l10 35 23 39h9v10h-8v108z") +
        rect(-39, 136, 78, 6) +
        rect(-43, 80, 86, 3, far) +
        circle(0, 109, 23, sun) +
        circle(0, 109, 20, ink) +
        circle(0, 109, 18, sun) +
        stroke("M-9 101l9 8 3-16", ink, 3) +
        rect(-6, 52, 12, 17, sun) +
        rect(-8, 154, 16, 29, mid),
    );
    for (let i = 0; i < 8; i++) a += rect(83 + i * 43, 179 + rand() * 12, 7, 9, sky);
    a +=
      stroke("M35 55Q150 134 305 24M35 65Q144 148 360 35", ink, 1.8) +
      stroke("M75 199V44m-27 18h54M55 75h40M398 195V70m-23 13h49", ink, 5);
  } else if (m === 0) {
    a += path(
      "M113 194V114L173 76l55 36 53-73 71 75v80zM214 111l66-82 83 88-10-2-73-73-54 70zM260 74V35h16v33zM156 188V93h-5l36-54 34 54h-8v92z",
    );
    for (let x = 135; x <= 339; x += 29)
      for (let y of [125, 155])
        a += rect(x, y, 10, 19, rand() > 0.35 ? sun : mid) + rect(x + 4, y, 2, 20) + rect(x, y + 7, 10, 2);
    a += rect(278, 70, 10, 23, sun) + rect(181, 76, 11, 16, sun) + stroke("M103 198h265m-250-8h239", mid, 3);
  } else if (m === 3) {
    a +=
      path("M184 235c170-60-8-44 66-123-34 69 151 68-10 123z", sky) +
      stroke("M134 107l77-46 88 71 48 32-132 29z", sun, 2);
    for (let [x, y] of [
      [134, 107],
      [211, 61],
      [299, 132],
      [347, 164],
      [215, 193],
    ])
      a += circle(x, y, 8, ink) + circle(x, y, 4, sun);
  } else {
    a +=
      path("M0 185Q90 130 180 171Q270 200 500 140V230H0Z") +
      stroke("M180 190l39-165 39 165M185 170l64-21-51-21 43-20-32-14 25-21-22-9 12-10", ink, 4) +
      stroke("M300 91q30-16 60 0m-48-15q20-10 36 0m-28-14q9-6 19 0", sun, 4);
  }
  for (let i = 0; i < 7; i++)
    a += group(141 + rand() * 235, 17 + rand() * 49, 0.55 + rand() * 0.65, stroke("M-9-3Q-3-3 0 1Q3-4 10-5", ink, 2));
  for (let i = 0; i < 13; i++) a += pine(i % 2 ? rand() * 80 : 500 - rand() * 95, 249, 80 + rand() * 150, ink);
  let speck = "";
  for (let i = 0; i < 160; i++)
    speck += "M" + Math.round(rand() * 500) + " " + Math.round(rand() * 230) + "h" + Math.ceil(rand() * 6);
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 500 230" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><defs><pattern id="' +
    uid +
    '" width="4" height="4" patternUnits="userSpaceOnUse"><path d="M0 0h4" stroke="' +
    ink +
    '" opacity=".22"/></pattern></defs>' +
    a +
    rect(0, 0, 500, 230, "url(#" + uid + ")") +
    path(speck, "none", 'stroke="' + sun + '" opacity=".4"') +
    "</svg>"
  );
}

export const covers = Array.from(
  { length: 5 },
  (_, i) => "data:image/svg+xml;charset=utf-8," + encodeURIComponent(art(i)),
);
