import { spawn } from "node:child_process";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import assert from "node:assert/strict";

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const root = path.resolve("desktop/test-data", `browser-${Date.now()}-${process.pid}`);
const profile = path.join(root, "profile");
await mkdir(profile, { recursive: true });
await mkdir("screenshots", { recursive: true });
const host = spawn(
  path.resolve(
    process.env.CLOTHESLINE_TEST_EXE ?? "desktop/dist/Clothesline.exe",
  ),
  ["--smoke-test"],
  { windowsHide: true, env: { ...process.env, CLOTHESLINE_DATA_DIR: root } },
);
let browser, socket;
try {
  let origin;
  for (let i = 0; i < 80; i++) {
    try {
      origin = await readFile(path.join(root, "smoke-url.txt"), "utf8");
      break;
    } catch {
      await wait(100);
    }
  }
  assert.ok(origin);
  const executable =
    process.env.CHROME_PATH ||
    "C:/Program Files/Google/Chrome/Application/chrome.exe";
  browser = spawn(
    executable,
    [
      "--headless=new",
      "--no-sandbox",
      "--disable-gpu",
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-background-networking",
      "--disable-component-update",
      "--remote-debugging-port=0",
      `--user-data-dir=${profile}`,
      "about:blank",
    ],
    { windowsHide: true, stdio: "ignore" },
  );
  let port;
  for (let i = 0; i < 100; i++) {
    try {
      port = Number(
        (
          await readFile(path.join(profile, "DevToolsActivePort"), "utf8")
        ).split("\n")[0],
      );
      break;
    } catch {
      await wait(100);
    }
  }
  assert.ok(port, "Headless Chrome failed to start");
  const pages = await (
    await fetch(`http://127.0.0.1:${port}/json/list`)
  ).json();
  const page = pages.find((p) => p.type === "page");
  socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = reject;
  });
  let id = 0;
  const pending = new Map();
  const errors = [];
  socket.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (message.method === "Runtime.exceptionThrown")
      errors.push(message.params.exceptionDetails.text);
    const item = pending.get(message.id);
    if (!item) return;
    pending.delete(message.id);
    clearTimeout(item.timeout);
    if (message.error) item.reject(new Error(message.error.message));
    else item.resolve(message.result);
  };
  const call = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const seq = ++id;
      const timeout = setTimeout(() => {
        pending.delete(seq);
        reject(new Error(`CDP timeout: ${method}`));
      }, 8000);
      pending.set(seq, { resolve, reject, timeout });
      socket.send(JSON.stringify({ id: seq, method, params }));
    });
  const evaluate = async (expression) => {
    const result = await call("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true,
      userGesture: true,
    });
    if (result.exceptionDetails)
      throw new Error(
        result.exceptionDetails.exception?.description ||
          result.exceptionDetails.text,
      );
    return result.result?.value;
  };
  const until = async (expression, description) => {
    for (let i = 0; i < 60; i++) {
      if (await evaluate(`Boolean(${expression})`)) return;
      await wait(100);
    }
    throw new Error(`UI assertion failed: ${description}`);
  };
  const capture = async (name) => {
    const shot = await call("Page.captureScreenshot", {
      format: "png",
      captureBeyondViewport: false,
    });
    await writeFile(
      path.resolve("screenshots", name),
      Buffer.from(shot.data, "base64"),
    );
  };
  await call("Page.enable");
  await call("Runtime.enable");
  await call("Emulation.setDeviceMetricsOverride", {
    width: 1440,
    height: 1080,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await call("Page.navigate", { url: origin });
  await until(
    `document.querySelector('.demo-offer button') && !document.querySelector('.page-heading .primary').disabled`,
    "hydration and native connection",
  );
  assert.equal(await evaluate("!!document.querySelector('.studio-nav .studio-mark-button')"),false);
  await evaluate("document.querySelector('.producer-footer button').click()");
  await until("document.querySelector('.studio-dialog .studio-sheet')","studio footer");
  assert.equal(await evaluate("document.querySelector('.studio-site').href"),"https://xiangsuwuxian.gulu9832.xyz/");
  await until("document.querySelectorAll('.channel-card img').length===6 && [...document.querySelectorAll('.channel-card img')].every(e=>e.naturalWidth>0)", "three account cards and three platform logos");
  await capture("studio-details-cards.png");
  for (const [index, platform] of ["微信公众号", "小红书", "抖音"].entries()) {
    await evaluate(`document.querySelectorAll('.channel-links button')[${index}].click()`);
    await until(`document.querySelector('.channel-original')?.alt === '${platform}完整账号卡' && document.querySelector('.channel-original').naturalWidth>0`, platform + " original card");
    await evaluate("document.querySelector('.channel-back').click()");
    await until(`document.activeElement === document.querySelectorAll('.channel-links button')[${index}]`, "restore focus");
  }
  await call("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: false });
  assert.equal(await evaluate("document.querySelector('.studio-dialog').scrollWidth <= document.querySelector('.studio-dialog').clientWidth"), true);
  await call("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1080, deviceScaleFactor: 1, mobile: false });
  await evaluate("document.querySelector('.studio-dialog button[aria-label=关闭弹窗]').click()");
  await evaluate("document.querySelector('button[aria-label=使用说明]').click()");
  await until("document.querySelector('.help-dialog .help-steps') && document.querySelector('.help-dialog .studio-sheet')","help includes instructions and studio");
  await evaluate("document.querySelector('.help-dialog button[aria-label=关闭弹窗]').click()");
  await evaluate("document.querySelector('button[aria-label=便签架设置]').click()");
  await evaluate("[...document.querySelectorAll('.modal button')].find(b=>b.textContent.includes('今日安静')).click()");
  await evaluate("document.querySelector('.modal button[aria-label=关闭弹窗]').click()");
  await until("document.querySelector('.quiet-notice button')","quiet mode gets its own action row");
  assert.equal(await evaluate("document.querySelector('.quiet-notice').innerText.match(/恢复提醒/g).length"),1);
  await evaluate("document.querySelector('.quiet-notice button').click()");
  await until("!document.querySelector('.quiet-notice')","quiet row clears after restore");
  assert.equal(await evaluate("document.querySelectorAll('.orbit-fixture').length"),0,"empty rod contains no placeholder note");
  await evaluate(
    `Array.from(document.querySelectorAll('.demo-offer button')).find(b=>b.textContent.includes('体验一下')).click()`,
  );
  await until(
    `document.querySelectorAll('.orbit-fixture').length === 4`,
    "four demo clothes",
  );
  const loadsStill =
    "Array.from(document.querySelectorAll('.orbit-load')).every(el => !el.style.transform)";
  await until(loadsStill, "stationary before drag");
  const mouse = (type, x, y, buttons) =>
    call("Input.dispatchMouseEvent", {
      type,
      x,
      y,
      button: type === "mouseMoved" ? "none" : "left",
      buttons,
      clickCount: 1,
    });
  const orbitDrag = async () => {
    await evaluate(
      "document.querySelector('.orbit-scene').scrollIntoView({block:'center',behavior:'instant'})",
    );
    await evaluate(
      "new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))",
    );
    const { x, y } = await evaluate(
      `(() => { const r=document.querySelector('.orbit-scene').getBoundingClientRect(); return {x:r.x+r.width*.5,y:r.y+12}; })()`,
    );
    await mouse("mousePressed", x, y, 1);
    for (let i = 1; i <= 8; i++) {
      await mouse("mouseMoved", x + 12 * i, y + 4 * i, 1);
      await wait(17);
    }
    await mouse("mouseReleased", x + 96, y + 32, 0);
  };
  const camera =
    "getComputedStyle(document.querySelector('.orbit-world')).transform";
  const before = await evaluate(camera);
  await orbitDrag();
  assert.equal(await evaluate(camera), before);
  await until(`!(${loadsStill})`, "drag produces wind");
  await until(loadsStill, "swing and twist settle after release");
  assert.equal(
    await evaluate("!!document.querySelector('[role=dialog]')"),
    false,
    "drag did not open task",
  );

  await capture("laundry-dashboard.png");
  await evaluate(`document.querySelector('.page-heading .primary').click()`);
  const titleField = ".note-field input[required]";
  const fill = (selector, value, type = "HTMLInputElement") => evaluate(
    `(() => {const e=document.querySelector(${JSON.stringify(selector)});Object.getOwnPropertyDescriptor(${type}.prototype,'value').set.call(e,${JSON.stringify(value)});e.dispatchEvent(new Event('input',{bubbles:true}));})()`,
  );
  const clickText = (scope, value) => evaluate(
    `[...document.querySelectorAll(${JSON.stringify(scope + ' button')})].find(b=>b.textContent.trim()===${JSON.stringify(value)}).click()`,
  );
  const key = async (value, code, modifiers = 0) => {
    await call("Input.dispatchKeyEvent", { type:"keyDown", key:value, windowsVirtualKeyCode:code, modifiers });
    await call("Input.dispatchKeyEvent", { type:"keyUp", key:value, windowsVirtualKeyCode:code, modifiers });
  };
  await until(`document.activeElement === document.querySelector('${titleField}')`, "automatic title focus");
  await until("document.querySelector('.note-preview').textContent.includes('今天全天')", "all-day default");
  assert.equal(await evaluate("document.querySelector('.note-primary').disabled"), true);
  await call("Input.imeSetComposition", { text: "zhong", selectionStart: 5, selectionEnd: 5 });
  await key("Enter", 13);
  await wait(180);
  assert.equal(await evaluate("!!document.querySelector('.note-dialog')"), true, "IME confirmation cannot submit the note");
  await call("Input.imeSetComposition", { text: "", selectionStart: 0, selectionEnd: 0 });
  await evaluate("document.querySelector('.note-field input[required]').select()");
  await call("Input.insertText", { text:"桌面同步测试" });
  await clickText(".note-dialog", "指定时刻");
  await evaluate(`(() => {
    const e=document.querySelector('.note-time input');
    const data = new DataTransfer();data.setData('text/plain','0000');
    e.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}));
  })()`);
  await until("document.querySelector('.note-preview').textContent.includes('该时间已过')", "past time feedback");
  await clickText(".note-dialog", "改为明天");
  await until("document.querySelector('.note-preview').textContent.includes('明天 00:00 截止')", "tomorrow shortcut");
  await clickText(".note-dialog", "指定日期");
  await call("Emulation.setDeviceMetricsOverride", { width: 570, height: 520, deviceScaleFactor: 1, mobile: false });
  await evaluate("document.querySelector('.note-date-button').click()");
  await until("document.querySelector('.note-calendar:popover-open')", "calendar opened");
  assert.equal(await evaluate(`(() => {const r=document.querySelector('.note-calendar').getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight;})()`), true);
  const focusedDay = await evaluate("document.activeElement.getAttribute('aria-label')");
  await key("ArrowRight", 39);
  await until(`document.activeElement.hasAttribute('data-calendar-focus') && document.activeElement.getAttribute('aria-label') !== ${JSON.stringify(focusedDay)}`, "calendar dates are navigable from the keyboard");
  await key("Escape", 27);
  await until("!document.querySelector('.note-calendar:popover-open') && document.querySelector('.note-dialog')", "Escape closes calendar first");
  assert.equal(await evaluate(`(() => {const r=document.querySelector('.note-footer').getBoundingClientRect();return r.bottom <= innerHeight;})()`), true);
  await call("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1080, deviceScaleFactor: 1, mobile: false });
  await clickText(".note-dialog", "快捷计时");
  await clickText(".note-dialog", "自定义");
  await fill('.note-stepper input[aria-label="分钟"]', "55");
  await evaluate("document.querySelector('button[aria-label=增加分钟]').click()");
  assert.equal(await evaluate("document.querySelector('.note-stepper input[aria-label=小时]').value"), "2");
  assert.equal(await evaluate("document.querySelector('.note-stepper input[aria-label=分钟]').value"), "0");
  await clickText(".note-dialog", "今天全天");
  const details = "第一行\n第二行\n第三行\n第四行\n第五行";
  await fill(".note-field textarea", details, "HTMLTextAreaElement");
  await wait(230);
  await capture("note-editor.png");
  await clickText(".note-dialog", "再想想");
  await until("!document.querySelector('.note-dialog')", "editor closes with draft");
  await evaluate("document.querySelector('.page-heading .primary').click()");
  await until("document.querySelector('.note-draft')", "draft persisted");
  await clickText(".note-dialog", "恢复草稿");
  assert.equal(await evaluate("document.querySelector('.note-field textarea').value"), details);
  await key("Enter", 13, 2);
  await until(
    `!document.querySelector('[role="dialog"]') && document.querySelectorAll('.orbit-fixture').length === 5`,
    "Ctrl+Enter saves the all-day note",
  );
  let state = await (await fetch(`${origin}/api/laundry`)).json();
  const newNote = state.tasks.find((t) => t.title === "桌面同步测试");
  assert.equal(newNote?.completedAt, null);
  assert.equal(newNote?.allDay, true);
  assert.equal(newNote?.priority, "normal");
  assert.equal(newNote?.note, details);
  assert.equal(await evaluate("getComputedStyle(document.querySelector('.orbit-item[aria-label*=桌面同步测试] .memo-note')).webkitLineClamp"), "4");
  const revisedDetails = details + "\n跨窗口变更";
  const token = await evaluate("document.querySelector('meta[name=clothesline-native]').content");
  const response = await fetch(`${origin}/api/laundry`, {
    method: "POST",
    headers: { "X-Clothesline-Token": token, "Content-Type": "application/json" },
    body: JSON.stringify({ type: "update", id: newNote.id, input: { ...newNote, note: revisedDetails } }),
  });
  assert.equal(response.status, 200);
  const untilAt = Date.now() + 1500;
  let synchronized = false;
  while (Date.now() < untilAt) {
    synchronized = await evaluate("document.querySelector('.orbit-item[aria-label*=桌面同步测试] .memo-note').textContent.includes('跨窗口变更')");
    if (synchronized) break;
    await wait(40);
  }
  assert.ok(synchronized, "a native write reaches the already-open board immediately");
  const noteSelector = '.orbit-item[aria-label*="桌面同步测试"] .memo-paper';
  await evaluate(
    `document.querySelector('${noteSelector}').scrollIntoView({block:'center',behavior:'instant'})`,
  );
  await evaluate(
    "new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))",
  );
  const grab = await evaluate(
    `(()=>{const r=document.querySelector('${noteSelector}').getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height*.6}})()`,
  );
  await mouse("mouseMoved", grab.x, grab.y, 0);
  await until(
    `getComputedStyle(document.querySelector('${noteSelector}')).transform!=="none"`,
    "paper lifts on hover",
  );
  await mouse("mousePressed", grab.x, grab.y, 1);
  await mouse("mouseMoved", grab.x - 40, grab.y + 15, 1);
  await until(
    'document.querySelector(".loose-memo") && !document.querySelector(".memo-basket").hidden',
    "whole sheet and basket appear",
  );
  const target = await evaluate(
    `(()=>{const b=document.querySelector('.memo-basket').getBoundingClientRect();return {x:b.left+b.width/2,y:b.top+b.height/2}})()`,
  );
  await mouse("mouseMoved", target.x, target.y, 1);
  await mouse("mouseReleased", target.x, target.y, 0);
  await wait(350);
  assert.equal(
    await evaluate('!!document.querySelector(".loose-memo")'),
    true,
    "roll remains visible in flight",
  );
  await until(
    `document.querySelectorAll('.orbit-fixture').length === 4`,
    "complete removes cloth",
  );
  await call("Page.reload");
  await until(
    `document.querySelectorAll('.orbit-fixture').length === 4 && document.querySelector('.schedule-block')`,
    "completion and schedule survive reload",
  );
  await evaluate("Array.from(document.querySelectorAll('.schedule-completed')).find(card=>card.textContent.includes('桌面同步测试')).click()");
  await until("document.querySelector('.schedule-detail h2')?.textContent.includes('桌面同步测试')", "completed note has its own grey card in the schedule");
  await clickText(".schedule-detail", "撤销完成");
  await until(
    `document.querySelectorAll('.orbit-fixture').length === 5`,
    "restore cloth",
  );
  await evaluate(
    `document.querySelector('button[aria-label="便签架设置"]').click()`,
  );
  await until(
    `document.querySelector('[role="dialog"] input[type="checkbox"]')`,
    "settings modal",
  );
  await evaluate(
    `document.querySelectorAll('[role="dialog"] input[type="checkbox"]')[1].click()`,
  );
  await until(
    'document.querySelector(".orbit-stage")?.hasAttribute("data-reduced")',
    "saved motion preference",
  );
  const reducedState = await (await fetch(`${origin}/api/laundry`)).json();
  assert.equal(
    reducedState.settings.reducedMotion,
    true,
    "reduced motion reaches native host",
  );
  await evaluate(
    `document.querySelector('button[aria-label="关闭弹窗"]').click()`,
  );
  const cameraBeforeReducedDrag = await evaluate(camera);
  await orbitDrag();
  assert.equal(await evaluate(camera), cameraBeforeReducedDrag);
  assert.equal(
    await evaluate(loadsStill),
    true,
    "reduced motion keeps the load stationary during navigation",
  );
  assert.equal(
    await evaluate(
      `Array.from(document.querySelectorAll('nav[aria-label="主导航"] button')).some(b=>b.textContent.includes("数据分析"))`,
    ),
    false,
    "account analytics is separate from the companion product",
  );
  await evaluate(
    `Array.from(document.querySelectorAll('nav button')).find(b=>b.textContent.includes("陪伴模式")).click()`,
  );
  await until(
    `document.querySelector('.companion-page .primary:not(:disabled)')`,
    "companion editor",
  );
  await evaluate(
    `document.querySelector('.companion-page .page-heading .primary').click()`,
  );
  await until(
    `document.querySelector('.companion-edit input')`,
    "new friend draft",
  );
  await evaluate(
    `(()=>{const e=document.querySelector('.companion-edit input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,'好友 A');e.dispatchEvent(new Event('input',{bubbles:true}));})()`,
  );
  await evaluate(
    `(()=>{const e=document.querySelector('.reminder-preferences input[type=checkbox]');if(!e.checked)e.click();})()`,
  );
  await evaluate(`document.querySelector('.editor-save .primary').click()`);
  await until(
    `document.querySelector('.companion-page .saved-badge') && !document.querySelector('.companion-page .draft-badge') && document.querySelector('.editor-save .primary').disabled`,
    "friend committed",
  );
  const phraseField = (phase) => `[data-phrase-phase="${phase}"] textarea`;
  assert.equal(await evaluate("document.querySelectorAll('.dialogue-insert').length"), 1);
  await evaluate(`document.querySelector(${JSON.stringify(phraseField("chat"))}).focus()`);
  assert.equal(await evaluate("document.querySelector('.dialogue-insert').disabled"), true);
  for (const [phase, text] of [["near", "快去处理吧"], ["overdue", "快做"]]) {
    const selector = JSON.stringify(phraseField(phase));
    await evaluate(`(()=>{const e=document.querySelector(${selector});e.focus();Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(e,${JSON.stringify(text)});e.dispatchEvent(new Event('input',{bubbles:true}));})()`);
    await evaluate(`document.querySelector(${selector}).setSelectionRange(2,${phase === "near" ? 4 : 2});document.querySelector('.dialogue-insert').click()`);
    const expected = phase === "near" ? "快去【当前任务】吧" : "快做【当前任务】";
    await until(`document.querySelector(${selector}).value===${JSON.stringify(expected)} && document.activeElement===document.querySelector(${selector}) && document.activeElement.selectionStart===2+'【当前任务】'.length`, "shared button inserts into the focused dialogue at the caret");
  }
  await evaluate("Array.from(document.querySelectorAll('.companion-page summary')).find(el=>el.textContent.includes('双人对话')).click()");
  await clickText(".companion-page", "＋ 添加对话组");
  for (const [index, line] of ["快开始了吗？", "我准备好了。"].entries()) {
    await evaluate(`(()=>{const e=document.querySelectorAll('.duet-turn textarea')[${index}];Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(e,${JSON.stringify(line)});e.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  }
  await evaluate("document.querySelector('.editor-save .primary').click()");
  await until("!document.querySelector('.companion-page .draft-badge')", "duo lines and task-name token saved");
  const updatedFriends = await evaluate(`fetch('/api/companion', {
    method:'POST',headers:{'Content-Type':'application/json','X-Clothesline-Token':document.querySelector('meta[name="clothesline-native"]').content},
    body:JSON.stringify({action:'read2'})
  }).then(r=>r.json())`);
  assert.deepEqual(updatedFriends.dialogueGroups[0].lines.map(turn=>turn.text), ["快开始了吗？", "我准备好了。"]);
  assert.ok(updatedFriends.members.some(member =>
    member.dialogue.near.includes("快去【当前任务】吧") && member.dialogue.overdue.includes("快做【当前任务】"),
  ));
  await capture("companion-dashboard.png");
  await call("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await until(`document.querySelector(".duet-editor") && document.documentElement.clientWidth === 390 &&
    (()=>{const card=document.querySelector(".duet-editor");const line=card.querySelector(".duet-turn");
    const speaker=line.querySelector("select").getBoundingClientRect();const text=line.querySelector("textarea").getBoundingClientRect();
    return card.scrollWidth<=card.clientWidth && text.top>=speaker.bottom && text.width>=speaker.width;})()`, "duo layout keeps dialogue below its speaker without overflow on mobile");
  await call("Emulation.setDeviceMetricsOverride", { width: 1440, height: 960, deviceScaleFactor: 1, mobile: false });

  await evaluate(
    `document.querySelectorAll('nav[aria-label="主导航"] button')[0].click()`,
  );
  await call("Emulation.setDeviceMetricsOverride", {
    width: 390,
    height: 844,
    deviceScaleFactor: 1,
    mobile: true,
  });
  await wait(200);
  assert.equal(
    await evaluate(`document.documentElement.scrollWidth <= 390`),
    true,
    "mobile horizontal overflow",
  );
  await capture("laundry-mobile.png");
  await call("Emulation.setDeviceMetricsOverride", { width: 570, height: 690, deviceScaleFactor: 1, mobile: false });
  await call("Page.navigate", { url: `${origin}/note-editor?detail=${newNote.id}` });
  await until("document.querySelectorAll('.note-detail-actions button').length === 3", "standalone details share the three task actions");
  await clickText(".note-detail-actions", "修改便签");
  await until("document.querySelector('.note-header h2')?.textContent === '修改便签'", "standalone edit uses the shared note dialog");
  assert.equal(await evaluate("document.querySelector('.note-field textarea').value"), revisedDetails);
  await clickText(".note-dialog", "1 小时");
  await evaluate(`(()=>{const e=document.querySelector('.note-reminder-options select');e.value='custom';e.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await until("document.querySelector('.note-reminder-options input')", "custom reminder input");
  await evaluate(`(()=>{const e=document.querySelector('.note-reminder-options input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,'18');e.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  await key("Enter", 13, 2);
  for (let i = 0; i < 25; i++) {
    state = await (await fetch(`${origin}/api/laundry`)).json();
    if (state.tasks.find(t=>t.id===newNote.id)?.durationMinutes === 60) break;
    await wait(100);
  }
  const updated = state.tasks.find(t=>t.id===newNote.id);
  assert.equal(updated.durationMinutes, 60);
  assert.equal(updated.allDay, false);
  assert.equal(updated.priority, "normal");
  assert.equal(updated.remindBeforeMinutes, 18);
  assert.deepEqual(errors, [], "runtime errors");
  console.log(
    "PASS: hydration, demo, drag-driven wind and damping, add, native data sync, complete, reload, restore, reduced motion, account analytics excluded, mobile layout, no runtime exceptions",
  );
  console.log(
    "Screenshots: screenshots/laundry-dashboard.png, companion-dashboard.png, laundry-mobile.png",
  );
} finally {
  socket?.close();
  browser?.kill();
  host.kill();
}
