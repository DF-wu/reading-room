"use strict";

(() => {
const $ = selector => document.querySelector(selector);
const view = $("#view"), modal = $("#modal"), gate = $("#gate"), app = $("#app");
const html = value => String(value).replace(/[&<>"']/g, c => ({"&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;"}[c]));
const icon = id => `<svg aria-hidden="true"><use href="icons.svg#${id}"/></svg>`;
const tool = (act, svg, label, more = "") =>
  `<button class="tool" data-act="${act}" title="${label}" aria-label="${label}" ${more}>${icon(svg)}</button>`;
const pad = n => String(n).padStart(2, "0");
const volume = n => "第" + ["", "一", "二", "三", "四", "五", "六", "七", "八", "九", "十", "十一", "十二", "十三", "十四"][n] + "卷";
const encoder = new TextEncoder(), decoder = new TextDecoder();
const storage = "qianye.reader.v1";
let key, catalog, images, state, world, book, chapter, section = "read";
let timer, saveTimer, revision = 0, painting = 0, galleryFilter = "全部", slides = [], slide = 0;
let textFile, chapters, focusMode = false, reading = false;
const compact = matchMedia("(max-width: 900px)");
const tabs = [
  ["shelf", "library", "書架"], ["read", "book-open", "閱讀"],
  ["lore", "orbit", "世界設定"], ["gallery", "images", "插畫集"]
];

function notify(message) {
  const toast = $("#toast");
  toast.textContent = message;
  toast.hidden = false;
  clearTimeout(timer);
  timer = setTimeout(() => toast.hidden = true, 2400);
}

function params(iv, id) {
  return {name:"AES-GCM", iv, additionalData:encoder.encode(id)};
}

async function openFile(id, json = true) {
  const activeKey = key;
  const response = await fetch("data/" + id + ".bin", {
    credentials:"omit", cache:id === "catalog" ? "no-store" : "default"
  });
  if (!response.ok) throw new Error("offline");
  const file = new Uint8Array(await response.arrayBuffer());
  const plain = await crypto.subtle.decrypt(params(file.subarray(0,12), id), activeKey, file.subarray(12));
  return json ? JSON.parse(decoder.decode(plain)) : plain;
}

// Persist reading positions and bookmarks as ciphertext only. The key stays in this tab.
async function save() {
  clearTimeout(saveTimer);
  const version = ++revision;
  try {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const data = await crypto.subtle.encrypt(params(iv, storage), key, encoder.encode(JSON.stringify(state)));
    if (version === revision) localStorage.setItem(storage, JSON.stringify([...iv, ...new Uint8Array(data)]));
  } catch {
    notify("此瀏覽器無法儲存進度");
  }
}

async function restore() {
  state = {w:0, v:1, c:0, pos:0, size:19, marks:[], night:false, recent:{}};
  try {
    const bytes = Uint8Array.from(JSON.parse(localStorage.getItem(storage) || "[]"));
    if (bytes.length) {
      const saved = await crypto.subtle.decrypt(params(bytes.subarray(0,12), storage), key, bytes.subarray(12));
      Object.assign(state, JSON.parse(decoder.decode(saved)));
    }
  } catch {
    notify("無法還原上次的閱讀位置");
  }
}

async function unlock(input) {
  const form = $("#unlock");
  form.hidden = true;
  $("#pass").value = "";
  let raw = input.trim().split("#k=").pop();
  $("#notice").textContent = "正在開啟文庫…";
  try {
    if (!/^[A-Za-z0-9_-]{43}$/.test(raw)) throw new Error("invalid");
    const bytes = Uint8Array.from(atob(raw.replace(/-/g, "+").replace(/_/g, "/") + "="), c => c.charCodeAt(0));
    key = await crypto.subtle.importKey("raw", bytes, "AES-GCM", false, ["encrypt", "decrypt"]);
    bytes.fill(0);
    raw = input = "";
    catalog = await openFile("catalog");
  } catch (error) {
    key = null;
    $("#notice").textContent = error.message === "invalid" || error.name === "OperationError"
      ? "無法解鎖，請確認私人連結是否完整。" : "無法讀取文庫，請確認網路後重試。";
    form.hidden = false;
    return;
  }
  images = new Map(catalog.gallery.map(image => [image.id, image]));
  await restore();
  gate.hidden = true;
  app.hidden = false;
  render();
}

$("#unlock").addEventListener("submit", e => {
  e.preventDefault();
  unlock($("#pass").value);
});

function fromLink() {
  const fragment = location.hash;
  history.replaceState(null, "", location.pathname);
  if (!fragment) {
    $("#notice").textContent = "請用私人連結開啟文庫。";
    $("#unlock").hidden = false;
  } else {
    unlock(fragment);
  }
}

async function lock() {
  reading = false;
  document.documentElement.hidden = true;
  if (state && key) await save();
  // Discard decrypted text, thumbnails, pending fetches, and the non-exportable key.
  location.replace(location.pathname);
}

const blobs = new Map();
function release(root) {
  for (const img of root.querySelectorAll("img[data-file]")) {
    observer.unobserve(img);
    if (blobs.has(img)) URL.revokeObjectURL(blobs.get(img));
    blobs.delete(img);
  }
}

async function loadImage(img) {
  try {
    const bytes = await openFile(img.dataset.file, false);
    if (!img.isConnected) return;
    const url = URL.createObjectURL(new Blob([bytes], {type:"image/webp"}));
    blobs.set(img, url);
    img.src = url;
    await img.decode();
    img.classList.add("ready");
  } catch {
    if (img.isConnected) {
      img.alt = "載入失敗，點選重試";
      img.classList.add("failed");
    }
  }
}

const observer = new IntersectionObserver(entries => {
  for (const entry of entries) {
    if (entry.isIntersecting) {
      observer.unobserve(entry.target);
      loadImage(entry.target);
    }
  }
}, {rootMargin:"320px"});

function observe(root) {
  root.querySelectorAll("img[data-file]").forEach(img => observer.observe(img));
}

function picture(id, full = false) {
  const image = images.get(id);
  return `<img data-file="${full ? image.full : image.thumb}" alt="${html(image.title)}">`;
}

function frame(id) {
  return `<figure>
    <button data-act="photo" data-id="${id}" class="plate">${picture(id, true)}
      <span aria-hidden="true">${icon("maximize-2")}</span>
    </button><figcaption>${html(images.get(id).title)}</figcaption>
  </figure>`;
}

function splitTitle(title) {
  const match = title.match(/^(Prologue|Epilogue|Chapter\s*\d+|第[一二三四五六七八九十百〇零0-9]+章|序章|終章|尾聲)[\s：:・｜|—·-]*(.*)$/i);
  if (!match || !match[2]) return ["", title];
  const local = {Prologue:"序章", Epilogue:"尾聲"};
  return [local[match[1]] || match[1], match[2]];
}

function toolbar() {
  document.documentElement.classList.toggle("dark", state.night);
  app.classList.toggle("focus", focusMode);
  $("#nav").innerHTML = tabs.map(([act, svg, label]) =>
    `<button data-act="${act}" ${section === act ? 'aria-current="page"' : ""}>${icon(svg)}${label}</button>`
  ).join("");
  $("#util").innerHTML = tool("search","search","搜尋文庫") + tool("marks","book-marked","我的書籤") +
    tool("theme", state.night ? "sun" : "moon", state.night ? "淺色模式" : "深色模式") + tool("lock","lock-keyhole","鎖定文庫");
}

function contents() {
  return `<aside id="toc" aria-label="章節目錄">
    <button data-act="switch" class="switch">${picture(book.cover)}
      <span><b>${html(world.name)}</b><small>${world.books.length} 卷</small></span>${icon("chevrons-up-down")}
    </button>
    <label class="volume"><select id="volume" aria-label="選擇卷別">
      ${world.books.map((b,i) => `<option value="${i}" ${i === state.v ? "selected" : ""}>${volume(i+1)}　${html(b.title)}</option>`).join("")}
    </select>${icon("chevron-down")}</label>
    <div class="toc-label">章節目錄 ${tool("download", "download", "下載本卷 EPUB")}</div>
    <div class="chapters">${book.chapters.map((c,i) => {
      const [label, title] = splitTitle(c.title);
      const numeral = label === "序章" ? "序" : ["尾聲","終章"].includes(label) ? "終" :
        pad(i + (splitTitle(book.chapters[0].title)[0] === "序章" ? 0 : 1));
      return `<button data-act="chapter" data-i="${i}" title="${html(c.title)}" ${state.c === i ? 'aria-current="location"' : ""}>
        <small>${numeral}</small><span>${html(title)}</span>${marked(i) ? icon("bookmark") : ""}
      </button>`;
    }).join("")}</div>
    <div class="progress"><label for="meter">本卷進度 <span id="percent"></span></label>
      <progress id="meter" max="1"></progress>
    </div>
  </aside><button id="scrim" aria-label="收起目錄" data-act="toc"></button>`;
}

function desk() {
  return `<div class="desk">
    ${tool("toc","panel-left","切換目錄")}
    <button class="crumb" data-act="switch">${html(world.name)}</button>${icon("chevron-right")}
    <span class="crumb">${volume(book.number)}</span>
    <div class="tools">
      ${section === "read" ? tool("font","type","調整字級") +
        tool("mark",marked() ? "bookmark-check" : "bookmark",marked() ? "移除書籤" : "加入書籤") +
        tool("focus",focusMode ? "minimize-2" : "maximize-2",focusMode ? "離開專注閱讀" : "專注閱讀") : ""}
    </div>
  </div>`;
}

function marked(c = state.c) {
  return state.marks.some(m => m.w === state.w && m.v === state.v && m.c === c);
}

function reader() {
  const [label, title] = splitTitle(chapter.title);
  const prev = state.c > 0 || state.v > 0;
  const next = state.c < book.chapters.length-1 || state.v < world.books.length-1;
  return `<article>
    <div class="chapter-name">${html(label || volume(book.number))}</div>
    <h1>${html(title)}</h1>
    ${chapter.images.slice(0,1).map(frame).join("")}
    <div id="prose" class="prose">正在讀取…</div>
    ${chapter.images.slice(1).map(frame).join("")}
    <footer>
      <button data-act="prev" ${prev ? "" : "disabled"}>${icon("arrow-left")}${state.c ? "上一章" : "上一卷"}</button>
      <button data-act="top">${icon("arrow-up")}回到頁首</button>
      <button data-act="next" ${next ? "" : "disabled"}>${state.c+1 < book.chapters.length ? "下一章" : "下一卷"}${icon("arrow-right")}</button>
    </footer>
  </article>`;
}

function shelf() {
  return `<div class="collection">
    <div class="heading"><h1>我的書架</h1><span>${catalog.worlds.length} 套作品</span></div>
    <div class="shelves">${catalog.worlds.map((w,i) => {
      const recent = state.recent[i];
      const current = w.books[recent?.v ?? 1];
      return `<button data-act="world" data-i="${i}">
        <div class="cover">${picture(current.cover)}</div>
        <h2>${html(w.name)}</h2><small>${w.books.length} 卷　${recent ? "續讀" + volume(current.number) : html(w.genres[0])}</small>
      </button>`;
    }).join("")}</div>
  </div>`;
}

function lore() {
  return `<div class="details">
    <div class="intro"><button data-act="photo" data-id="${book.cover}">${picture(book.cover)}</button>
      <div><h1>${html(world.name)}</h1><small>${world.genres.map(html).join("　／　")}</small>
      <p>${html(world.summary)}</p></div>
    </div>
    ${[["world","世界觀","globe"],["characters","登場人物","users"]].map(([group,name,svg]) =>
      `<h2>${icon(svg)}${name}</h2>${world[group].map((item,i) => {
        const pictureId = item.portrait;
        return `<section id="${group}-${i}">${pictureId ? `<button data-act="photo" data-id="${pictureId}">${picture(pictureId)}</button>` : ""}
          <div><h3>${html(item.title)}</h3><p>${html(item.body)}</p></div></section>`;
      }).join("")}`).join("")}
  </div>`;
}

function bookImages() {
  return [book.cover, ...book.chapters.flatMap(c => c.images)].map(id => images.get(id));
}

function selectedImages() {
  if (galleryFilter === "本卷") return bookImages();
  return catalog.gallery.filter(g => g.world === world.id && (galleryFilter === "全部" || g.category === galleryFilter));
}

function gallery() {
  const list = selectedImages();
  const categories = new Set(catalog.gallery.filter(g => g.world === world.id).map(g => g.category));
  return `<div class="collection">
    <div class="heading"><h1>插畫集</h1><span>${list.length} 幅</span></div>
    <div class="filters">${["全部","本卷","劇情","人物","場景","道具","封面","其他"].filter((f,i) => i<2 || categories.has(f))
      .map(f => `<button data-act="filter" aria-pressed="${galleryFilter === f}">${f}</button>`).join("")}</div>
    <div class="prints">${list.map(g =>
      `<button data-act="photo" data-id="${g.id}"><div>${picture(g.id)}</div><span>${html(g.title)}</span></button>`
    ).join("")}</div></div>`;
}

function remember() {
  const {w,v,c,pos} = state;
  state.recent[w] = {v,c,pos};
}

function progress() {
  if (!$("#meter")) return;
  const fraction = (state.c + state.pos) / book.chapters.length;
  $("#meter").value = fraction;
  $("#percent").textContent = Math.round(fraction * 100) + "%";
}

function track() {
  if (!reading) return;
  state.pos = Math.min(1, Math.max(0, scrollY / Math.max(1, document.documentElement.scrollHeight - innerHeight)));
  remember();
  progress();
  clearTimeout(saveTimer);
  saveTimer = setTimeout(save, 300);
}
addEventListener("scroll", track, {passive:true});
document.addEventListener("visibilitychange", () => {
  if (document.hidden && state && key) save();
});
addEventListener("pageshow", event => {
  if (event.persisted) lock();
});

async function render() {
  const token = ++painting;
  reading = false;
  world = catalog.worlds[state.w];
  book = world.books[state.v];
  chapter = book.chapters[state.c];
  toolbar();
  view.classList.remove("open");
  release(view);
  const page = {shelf, read:reader, lore, gallery}[section]();
  view.innerHTML = section === "shelf" ? `<main>${page}</main>` :
    contents() + `<main class="page">${desk()}${page}</main>`;
  scrollTo(0,0);
  observe(view);
  if (section === "shelf") return;
  const current = $(".chapters [aria-current]");
  current.parentNode.scrollTop = current.offsetTop - current.parentNode.clientHeight / 2;
  progress();
  if (section !== "read") return;
  try {
    if (textFile !== book.text) {
      const file = book.text;
      const data = await openFile(file);
      if (token !== painting) return;
      textFile = file;
      chapters = data;
    }
    const prose = $("#prose");
    // The authenticated builder escapes source text and renders the EPUB Markdown subset.
    prose.innerHTML = chapters[state.c];
    prose.style.fontSize = state.size + "px";
    requestAnimationFrame(() => {
      if (token !== painting) return;
      scrollTo(0, state.pos * (document.documentElement.scrollHeight-innerHeight));
      reading = true;
    });
  } catch {
    if (token === painting) $("#prose").innerHTML = '無法讀取本卷。<button class="primary" data-act="read">重試</button>';
  }
}

function navigate(page, w = state.w, v = state.v, c = state.c, pos = state.pos) {
  dismiss();
  if (page !== "read") focusMode = false;
  if (w !== state.w) galleryFilter = "全部";
  section = page;
  Object.assign(state, {w,v,c,pos});
  remember();
  save();
  render();
}

function openWorld(w) {
  const {v,c,pos} = state.recent[w] || {v:1,c:0,pos:0};
  navigate(section === "shelf" ? "read" : section, w,v,c,pos);
}

function turn(direction) {
  let {w,v,c} = state;
  c += direction;
  if (c >= book.chapters.length) {
    if (v+1 >= world.books.length) return;
    v++; c = 0;
  } else if (c < 0) {
    if (v === 0) return;
    v--; c = world.books[v].chapters.length-1;
  }
  navigate("read",w,v,c,0);
}

function dismiss() {
  if (modal.open) modal.close();
  release(modal);
  modal.replaceChildren();
  slides = [];
}

function panel(title, content, kind = "") {
  release(modal);
  modal.className = kind;
  modal.setAttribute("aria-label", title);
  modal.innerHTML = `<div class="dialog-head"><h2>${html(title)}</h2>${tool("close","x","關閉")}</div>${content}`;
  if (!modal.open) modal.showModal();
  observe(modal);
}

function chooseWorld() {
  panel("選擇作品", `<div class="options">${catalog.worlds.map((w,i) =>
    `<button data-act="world" data-i="${i}">${picture(w.books[state.recent[i]?.v ?? 1].cover)}
      <span>${html(w.name)}<small>${w.books.length} 卷</small></span>${i === state.w ? icon("check") : ""}
    </button>`).join("")}</div>`);
}

function result(w,v,c,pos=0) {
  const series = catalog.worlds[w], b = series.books[v];
  return `<button data-act="jump" data-w="${w}" data-v="${v}" data-i="${c}" data-pos="${pos}">
    <span><small>${html(series.name)}　${volume(v+1)}　${html(b.title)}</small>${html(b.chapters[c].title)}</span>
    ${icon("chevron-right")}</button>`;
}

function search(query) {
  query = query.toLocaleLowerCase().trim();
  const list = [];
  catalog.worlds.forEach((w,i) => {
    w.books.forEach((b,j) => {
      if (!query || (w.name + " " + b.title).toLocaleLowerCase().includes(query)) {
        list.push(`<button data-act="jump" data-w="${i}" data-v="${j}" data-i="0" data-pos="0">
          <span><small>${html(w.name)}</small>${volume(j+1)}　${html(b.title)}</span>${icon("book-open")}</button>`);
      } else {
        b.chapters.forEach((c,k) => {
          if (c.title.toLocaleLowerCase().includes(query)) list.push(result(i,j,k));
        });
      }
    });
    if (query) w.characters.forEach((person,k) => {
      if (person.title.toLocaleLowerCase().includes(query)) {
        list.push(`<button data-act="character" data-w="${i}" data-i="${k}"><span><small>${html(w.name)}　人物設定</small>${html(person.title)}</span>${icon("users")}</button>`);
      }
    });
  });
  $("#results").innerHTML = list.join("") || "<p>找不到符合的作品或章節。</p>";
}

function showSlide(index) {
  slide = (index+slides.length) % slides.length;
  const image = slides[slide];
  const target = world.books.find(b => b.chapters.some(c => c.images.includes(image.id)));
  const jump = target ? `<button data-act="jump" data-w="${state.w}" data-v="${target.number-1}"
     data-i="${target.chapters.findIndex(c => c.images.includes(image.id))}" data-pos="0">${icon("book-open")}閱讀本章</button>` : "";
  panel(image.title, `<div class="lightbox"><button data-act="zoom" aria-label="切換原尺寸">${picture(image.id,true)}</button></div>
    <div class="controls">${tool("left","chevron-left","上一幅")}${slide+1} / ${slides.length}
      ${tool("right","chevron-right","下一幅")}${tool("zoom","zoom-in","縮放圖片")}${jump}</div>`, "photo");
}

async function downloadBook() {
  const source = book.epub;
  const filename = world.name + " " + volume(book.number) + "《" + book.title + "》.epub";
  notify("正在準備電子書…");
  try {
    const data = await openFile(source, false);
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([data],{type:"application/epub+zip"}));
    link.download = filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
    notify("已解密，請妥善保管下載的 EPUB");
  } catch {
    notify("無法下載，請稍後再試");
  }
}

function toggleMark() {
  if (marked()) {
    state.marks = state.marks.filter(m => m.w !== state.w || m.v !== state.v || m.c !== state.c);
    notify("已移除書籤");
  } else {
    const {w,v,c,pos} = state;
    state.marks.unshift({w,v,c,pos});
    notify("已加入書籤");
  }
  save();
  render();
}

function resize(delta) {
  state.size = Math.max(16, Math.min(30, state.size + delta));
  $("#prose").style.fontSize = state.size + "px";
  $("#size").textContent = state.size + " px";
  scrollTo(0,state.pos * (document.documentElement.scrollHeight-innerHeight));
  save();
}

document.addEventListener("change", e => {
  if (e.target.id === "volume") navigate(section, state.w, Number(e.target.value), 0, 0);
});

modal.addEventListener("cancel", e => { e.preventDefault(); dismiss(); });
modal.addEventListener("click", e => {
  if (e.target === modal && !modal.matches(":hover")) dismiss();
});

document.addEventListener("click", e => {
  if (e.target.matches("img.failed")) {
    e.target.classList.remove("failed");
    loadImage(e.target);
    return;
  }
  const button = e.target.closest("button[data-act]");
  if (!button || !state) return;
  const {act,i,w,v,id,pos} = button.dataset;
  switch (act) {
    case "read": case "shelf": case "lore": case "gallery": navigate(act); break;
    case "chapter": navigate("read", state.w, state.v, +i, 0); break;
    case "world": openWorld(+i); break;
    case "jump": navigate("read", +w, +v, +i, +pos); break;
    case "character": {
      const recent = state.recent[w] || {v:1, c:0, pos:0};
      navigate("lore", +w, recent.v, recent.c, recent.pos);
      $("#characters-" + i).scrollIntoView();
      break;
    }
    case "switch": chooseWorld(); break;
    case "prev": turn(-1); break;
    case "next": turn(1); break;
    case "top": scrollTo(0,0); break;
    case "download": downloadBook(); break;
    case "focus": focusMode = !focusMode; render(); break;
    case "toc":
      if (focusMode) { focusMode = false; render(); }
      view.classList.toggle(compact.matches ? "open" : "fold");
      break;
    case "mark": toggleMark(); break;
    case "marks":
      panel("我的書籤", `<div class="options">${state.marks.map(m => result(m.w,m.v,m.c,m.pos)).join("") ||
        "<p>閱讀時點選書籤，即可在這裡回到該段落。</p>"}</div>`);
      break;
    case "theme": state.night = !state.night; toolbar(); save(); break;
    case "font":
      panel("閱讀字級", `<div class="controls">${tool("minus","minus","縮小字級")}<span id="size">${state.size} px</span>${tool("plus","plus","放大字級")}</div>`, "font");
      break;
    case "plus": resize(1); break;
    case "minus": resize(-1); break;
    case "filter": galleryFilter = button.textContent; render(); break;
    case "photo":
      slides = section === "read" ? bookImages() : section === "gallery" ? selectedImages() :
        catalog.gallery.filter(g => g.world === world.id);
      showSlide(slides.findIndex(g => g.id === id));
      break;
    case "left": showSlide(slide-1); break;
    case "right": showSlide(slide+1); break;
    case "zoom": $(".lightbox").classList.toggle("zoom"); break;
    case "search":
      panel("搜尋文庫", '<input type="search" id="query" placeholder="作品、卷名、章名或人物" aria-label="關鍵字"><div class="options" id="results"></div>');
      $("#query").focus();
      $("#query").addEventListener("input", e => search(e.target.value));
      search("");
      break;
    case "close": dismiss(); break;
    case "lock": lock(); break;
  }
});

document.addEventListener("keydown", e => {
  if (app.hidden || e.target.matches("input, select") || e.altKey || e.ctrlKey || e.metaKey) return;
  if (e.key === "Escape" && !modal.open) {
    view.classList.remove("open");
    if (focusMode) { focusMode = false; render(); }
  }
  if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
  const direction = e.key === "ArrowLeft" ? -1 : 1;
  if (modal.open) {
    if (slides.length && !$(".zoom")) showSlide(slide + direction);
  } else if (section === "read") turn(direction);
});

addEventListener("hashchange", () => {
  if (app.hidden) fromLink();
  else history.replaceState(null, "", location.pathname);
});
fromLink();
})();
