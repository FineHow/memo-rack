"use client";
import { useCallback, useRef, useState } from "react";
import {
  EMPTY_COMPANIONS,
  newCompanion,
  dialogueFor,
  type Companion,
  type CompanionState,
  type Dialogue,
  type DialogueGroup,
} from "@/lib/companion";
import {
  saveCompanions,
  useCompanions,
  retryCompanions,
  restoreCompanionBackup,
  nativeToken,
} from "@/lib/companion-store";
import { isQuiet } from "@/lib/reminders";
import { useLaundry, useClock, dispatchLaundry } from "@/lib/laundry-store";
import defaults from "@/public/brand/dialogue.json";
import { Modal } from "./laundry-dialogs";
import { PhotoEditor } from "./photo-editor";
import { CompanionRack, MemberArt } from "./companion-rack";

const taskToken = "【当前任务】";

export async function companionSettings(action: string) {
  if (action !== "read") throw Error("请在我的搭子中保存设置");
  const { companionRequest, nativeToken } = await import(
    "@/lib/companion-store"
  );
  if (nativeToken()) return companionRequest("read2");
  return {
    ...EMPTY_COMPANIONS,
    ...JSON.parse(localStorage.getItem("memo-rack-companion-v2") || "{}"),
  };
}
export function CompanionPanel() {
  const saved = useCompanions();
  const laundry = useLaundry(),
    now = useClock();
  const [draft, setDraft] = useState<CompanionState | null>(null),
    [selected, setSelected] = useState(""),
    [editor, setEditor] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const dialogueFields = useRef<HTMLFieldSetElement>(null);
  const [activePhrase, setActivePhrase] = useState<{
    memberId: string;
    phase: keyof Dialogue;
    index: number;
  } | null>(null);
  const [confirmAction, setConfirmAction] = useState<
    "remove" | "restore" | null
  >(null);
  const closeConfirm = useCallback(() => setConfirmAction(null), []);
  const closeEditor = useCallback(() => setEditor(false), []);
  const pref = draft || saved.state,
    member =
      pref.members.find((m) => m.id === selected) ||
      pref.members.find((m) => m.id === pref.currentId) ||
      pref.members[0];
  function change(next: CompanionState) {
    setDraft(next);
    setNotice("尚未上架 · 草稿");
    setError("");
  }
  function update(m: Companion) {
    change({
      ...pref,
      members: pref.members.map((v) => (v.id === m.id ? m : v)),
    });
  }
  function updateLines(phase: keyof Dialogue, lines: string[]) {
    if (!member) return;
    update({
      ...member,
      dialogue: { ...dialogueFor(member), [phase]: lines },
      phrases: [],
      phraseMode: "mixed",
    });
  }
  const editingPhrase =
    activePhrase && activePhrase.memberId === member?.id ? activePhrase : null;
  const canInsertTask =
    !editingPhrase || editingPhrase.phase === "near" || editingPhrase.phase === "overdue";

  function insertTask() {
    if (!member || !canInsertTask) return;
    const { phase, index } = editingPhrase ?? { phase: "near" as const, index: 0 };
    const field = dialogueFields.current
      ?.querySelector(`[data-phrase-phase="${phase}"]`)
      ?.querySelectorAll("textarea")[index];
    if (!field) return;
    const start = editingPhrase ? field.selectionStart : field.value.length;
    const end = editingPhrase ? field.selectionEnd : start;
    const next = field.value.slice(0, start) + taskToken + field.value.slice(end);
    if (next.length > field.maxLength) {
      field.focus({ preventScroll: true });
      return;
    }
    const lines = [...dialogueFor(member)[phase]];
    lines[index] = next;
    updateLines(phase, lines);
    requestAnimationFrame(() => {
      if (!field.isConnected) return;
      field.focus();
      field.setSelectionRange(start + taskToken.length, start + taskToken.length);
    });
  }
  function add() {
    const m = newCompanion(crypto.randomUUID());
    change({
      ...pref,
      members: [...pref.members, m],
      currentId: pref.currentId || m.id,
      enabled: true,
      displayedIds: [...pref.displayedIds, m.id],
    });
    setSelected(m.id);
    setNotice("新好友尚未上架，请编辑照片");
  }
  return (
    <section className="companion-page">
      <div className="page-heading">
        <div>
          <h1>我的搭子</h1>
          <p>选搭子 → 编辑造型 → 提醒方式</p>
        </div>
        <button
          className="button primary"
          disabled={!saved.ready}
          onClick={add}
        >
          ＋ 添加好友
        </button>
      </div>
      <div className="companion-save-state" role="status">
        <span className={draft ? "draft-badge" : "saved-badge"}>
          {saved.saving
            ? "保存中…"
            : draft
              ? "尚未上架 · 草稿"
              : saved.ready
                ? "已保存"
                : "读取中…"}
        </span>
        <span>
          {notice && !notice.includes("草稿") && !notice.startsWith("已保存")
            ? notice
            : draft
              ? "更改尚未上架。"
              : ""}
        </span>
      </div>
      {(error || saved.error) && (
        <p role="alert" className="form-error">
          {error || saved.error}
          {(saved.error || error.includes("重试读取")) && (
            <span className="error-recovery-actions">
              <button
                className="button"
                onClick={() =>
                  void retryCompanions()
                    .then(() => setError(""))
                    .catch((e) => setError(e.message))
                }
              >
                重试读取
              </button>
              {!nativeToken() && (
                <button
                  className="button"
                  onClick={() => setConfirmAction("restore")}
                >
                  恢复搭子备份
                </button>
              )}
            </span>
          )}
        </p>
      )}
      <section className="member-shelf">
        <div className="flow-step-heading">
          <span>01</span>
          <div>
            <h2>选搭子</h2>
            <p>编辑对象与当前陪伴分别选择。</p>
          </div>
        </div>
        <div className="member-library" aria-label="搭子选择">
          {pref.members.map((m) => (
            <button
              key={m.id}
              className={member?.id === m.id ? "selected" : ""}
              onClick={() => {
                setSelected(m.id);
                setNotice(
                  `正在编辑 ${m.name}，当前陪伴为 ${pref.members.find((v) => v.id === pref.currentId)?.name || "未选择"}`,
                );
              }}
            >
              <span>
                <MemberArt member={m} />
              </span>
              <b>{m.name}</b>
              <small>
                {m.id === pref.currentId
                  ? "当前陪伴"
                  : pref.displayedIds.includes(m.id)
                    ? "已上架"
                    : "成员库"}
              </small>
            </button>
          ))}
        </div>
      </section>
      <div className="companion-setup-grid">
        <div className="preview-column">
          <CompanionRack
            preferences={pref}
            onReorder={(displayedIds) => change({ ...pref, displayedIds })}
            selectedId={member?.id}
            previewOnly
            onMember={(id) => {
              setSelected(id);
              setNotice(
                `正在编辑 ${pref.members.find((m) => m.id === id)?.name}`,
              );
            }}
          />
          {member && (
            <fieldset className="dialogue-fields" key={member.id} ref={dialogueFields}>
              <legend>搭子的台词</legend>
              <div className="dialogue-tools">
                <p>每行一句，搭子随机选一句。留空使用默认台词。</p>
                <button
                  type="button"
                  className="button dialogue-insert"
                  disabled={!canInsertTask}
                  title="插入到正在编辑的快超时或已超时台词"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={insertTask}
                >
                  插入当前任务
                </button>
              </div>
              {(
                [
                  ["chat", "平时聊天"],
                  ["near", "快超时"],
                  ["overdue", "已超时"],
                  ["done", "完成后"],
                ] as const
              ).map(([key, label]) => {
                const lines = dialogueFor(member)[key];
                const values = lines.length ? lines : [""];
                const setLines = (entries: string[]) => updateLines(key, entries);
                return (
                  <div className="field phrase-group" key={key} data-phrase-phase={key}>
                    <strong>{label}</strong>
                    {values.map((line, index) => (
                      <div className="phrase-row" key={index}>
                        <textarea
                          rows={1}
                          maxLength={120}
                          aria-label={label + "第" + (index + 1) + "句"}
                          placeholder={defaults[key][
                            index % defaults[key].length
                          ].replace("{任务名}", "出门散散步")}
                          value={line}
                          onFocus={() => setActivePhrase({ memberId: member.id, phase: key, index })}
                          onChange={(e) =>
                            setLines([
                              ...values.slice(0, index),
                              ...e.target.value.split("\n"),
                              ...values.slice(index + 1),
                            ])
                          }
                          onKeyDown={(e) => {
                            if (
                              e.key === "Enter" &&
                              !e.nativeEvent.isComposing
                            ) {
                              e.preventDefault();
                              if (values.length >= 40) return;
                              const group = e.currentTarget.closest(".field");
                              setLines([
                                ...values.slice(0, index + 1),
                                "",
                                ...values.slice(index + 1),
                              ]);
                              requestAnimationFrame(() =>
                                group
                                  ?.querySelectorAll("textarea")
                                  [index + 1]?.focus(),
                              );
                            }
                          }}
                        />
                        {values.length > 1 && (
                          <button
                            className="text-button"
                            aria-label={
                              "删除" + label + "第" + (index + 1) + "句"
                            }
                            onClick={() => {
                              setLines(values.filter((_, i) => i !== index));
                              if (editingPhrase?.phase === key && editingPhrase.index >= index) {
                                setActivePhrase({
                                  ...editingPhrase,
                                  index: editingPhrase.index > index ? editingPhrase.index - 1 : Math.min(index, values.length - 2),
                                });
                              }
                            }}
                          >
                            移除
                          </button>
                        )}
                      </div>
                    ))}
                    <button
                      className="text-button add-phrase"
                      disabled={values.length >= 40}
                      onClick={() => setLines([...values, ""])}
                    >
                      ＋ 添加一句
                    </button>
                    {key === "chat" && (
                      <>
                        <label className="check-line">
                          <input
                            type="checkbox"
                            checked={pref.autoChat}
                            onChange={(e) =>
                              change({ ...pref, autoChat: e.target.checked })
                            }
                          />
                          主陪主动聊天
                        </label>
                        {pref.autoChat && isQuiet(laundry.state, now) && (
                          <small>
                            挂件处于安静模式，恢复提醒后会主动聊天。
                          </small>
                        )}
                        {pref.autoChat && !pref.enabled && (
                          <small>
                            开启「显示陪伴成员」后，主陪会在桌面开口。
                          </small>
                        )}
                        {pref.autoChat && (
                          <label className="field">
                            主动聊天间隔（秒）
                            <input
                              type="number"
                              min={10}
                              max={3600}
                              value={pref.chatSeconds}
                              onChange={(e) =>
                                change({
                                  ...pref,
                                  chatSeconds: Number(e.target.value),
                                })
                              }
                            />
                          </label>
                        )}
                      </>
                    )}
                  </div>
                );
              })}
            </fieldset>
          )}
        </div>
        <div className="edit-column">
          <section className="companion-edit">
            <div className="flow-step-heading">
              <span>02</span>
              <div>
                <h2>编辑造型</h2>
                <p>
                  {member
                    ? "正在编辑 · " + member.name
                    : "先添加搭子，再选择照片卡或陪伴小人。"}
                </p>
              </div>
            </div>
            {!member ? (
              <button className="button primary" onClick={add}>
                添加搭子
              </button>
            ) : (
              <>
                <label className="field">
                  姓名
                  <input
                    maxLength={40}
                    value={member.name}
                    onChange={(e) =>
                      update({ ...member, name: e.target.value })
                    }
                  />
                </label>
                <div className="heading-actions">
                  <button
                    className="button primary"
                    onClick={() => setEditor(true)}
                  >
                    编辑照片与造型
                  </button>
                </div>
                <div className="member-secondary-actions">
                  <button
                    className="button"
                    disabled={pref.currentId === member.id}
                    onClick={() =>
                      change({
                        ...pref,
                        currentId: member.id,
                        displayedIds: [
                          member.id,
                          ...pref.displayedIds.filter((id) => id !== member.id),
                        ],
                      })
                    }
                  >
                    {pref.currentId === member.id ? "正在陪伴" : "设为当前陪伴"}
                  </button>
                  <button
                    className="button"
                    disabled={member.id === pref.currentId}
                    onClick={() => {
                      if (pref.displayedIds.includes(member.id)) {
                        change({
                          ...pref,
                          displayedIds: pref.displayedIds.filter(
                            (id) => id !== member.id,
                          ),
                        });
                      } else
                        change({
                          ...pref,
                          displayedIds: [...pref.displayedIds, member.id],
                        });
                    }}
                  >
                    {pref.displayedIds.includes(member.id) ? "收起" : "上架"}
                  </button>
                </div>

                <button
                  className="text-button"
                  onClick={() => setConfirmAction("remove")}
                >
                  移除好友
                </button>
              </>
            )}
          </section>
          <div className="reminder-preferences">
            <div className="flow-step-heading">
              <span>03</span>
              <div>
                <h2>提醒方式</h2>
                <p>临期挂在杆上提醒，真正超时后再追逐。</p>
              </div>
            </div>
            <div className="reminder-tiles">
              <section>
                <h3>挂架互动</h3>{" "}
                <label className="check-line">
                  <input
                    type="checkbox"
                    checked={pref.enabled}
                    onChange={(e) =>
                      change({ ...pref, enabled: e.target.checked })
                    }
                  />{" "}
                  显示陪伴成员
                </label>
                <p>主陪固定在左侧。左右拖动其他搭子的挂钩可以排序。</p>
                <fieldset className="relief-options">
                  <legend>解压玩法</legend>
                  {(
                    [
                      ["slap", "重拍好友", "轻点旋转"],
                      ["sling", "拉绳弹飞", "拉远后松手"],
                    ] as const
                  ).map(([game, label, hint]) => (
                    <label key={game}>
                      <input
                        type="checkbox"
                        checked={pref.relief === game || pref.relief === "both"}
                        onChange={(e) => {
                          const other = game === "slap" ? "sling" : "slap";
                          const hasOther =
                            pref.relief === other || pref.relief === "both";
                          change({
                            ...pref,
                            relief: e.target.checked
                              ? hasOther
                                ? "both"
                                : game
                              : hasOther
                                ? other
                                : "off",
                          });
                        }}
                      />
                      <span>
                        {label}
                        <small>{hint}</small>
                      </span>
                    </label>
                  ))}
                  <button
                    className="text-button"
                    disabled={pref.relief === "off"}
                    onClick={() => change({ ...pref, relief: "off" })}
                  >
                    {pref.relief === "off" ? "玩法已关闭" : "关闭全部玩法"}
                  </button>
                </fieldset>
              </section>
              <section>
                <h3>任务提醒</h3>{" "}
                <p>快超时和已超时会自动冒泡。开启安静后暂停提醒。</p>
                <label className="field">
                  临期动作
                  <select
                    value={pref.motion}
                    onChange={(e) =>
                      change({
                        ...pref,
                        motion: e.target.value as CompanionState["motion"],
                      })
                    }
                  >
                    <option value="swing">疯狂荡秋千</option>
                    <option value="mirror">镜像暴走</option>
                    <option value="lash">左右狂甩</option>
                    <option value="text">安静文字提醒</option>
                  </select>
                </label>
                <label className="check-line">
                  <input
                    type="checkbox"
                    checked={pref.chaseEnabled}
                    onChange={(e) =>
                      change({ ...pref, chaseEnabled: e.target.checked })
                    }
                  />{" "}
                  超时提醒期间由当前搭子镜像追逐
                </label>
              </section>
            </div>{" "}
            <details>
              <summary>高级提醒设置</summary>
              {(
                [
                  ["超时重复提醒间隔（秒）", "interval", 10, 3600],
                  ["单次临期动作（秒）", "nearSeconds", 1, 60],
                  ["单次超时提醒（秒）", "chaseSeconds", 1, 60],
                ] as const
              ).map(([label, k, min, max]) => (
                <label className="field" key={k}>
                  {label}
                  <input
                    type="number"
                    min={min}
                    max={max}
                    value={pref[k]}
                    onChange={(e) => change({ ...pref, [k]: +e.target.value })}
                  />
                </label>
              ))}
              <label className="check-line">
                <input
                  type="checkbox"
                  checked={pref.allMembers}
                  onChange={(e) =>
                    change({ ...pref, allMembers: e.target.checked })
                  }
                />{" "}
                临期全员一起动作
              </label>
              <p>
                每张便签可设置提前提醒时间，默认跟随便签架设置。点击「安静」暂停提醒。
              </p>
            </details>
            <DialogueGroups
              members={pref.members}
              groups={pref.dialogueGroups}
              onChange={(dialogueGroups) => change({ ...pref, dialogueGroups })}
            />
          </div>
        </div>
      </div>
      <div className="editor-save">
        <button
          className="button"
          disabled={!draft || saved.saving}
          onClick={() => {
            setDraft(null);
            setError("");
            setNotice("已恢复最后成功版本");
          }}
        >
          取消修改
        </button>
        <button
          className="button primary"
          disabled={!draft || saved.saving || !saved.ready}
          onClick={async () => {
            try {
              setError("");
              const removed = saved.state.members.filter(
                (m) => !pref.members.some((n) => n.id === m.id),
              );
              for (const m of removed)
                await dispatchLaundry({ type: "unassign", id: m.id });
              await saveCompanions(pref);
              setDraft(null);
              setNotice("已保存并上架");
            } catch (e) {
              setError(
                e instanceof Error
                  ? e.message
                  : "保存失败，请重试；上次成功版本仍可使用",
              );
            }
          }}
        >
          保存并上架
        </button>
      </div>
      <p className="muted">
        网页可预览页面内追逐，Windows 挂件支持跨应用提醒。
      </p>
      {confirmAction && (
        <Modal
          title={
            confirmAction === "restore"
              ? "恢复搭子备份？"
              : `移除${member?.name}？`
          }
          close={closeConfirm}
        >
          <p>
            {confirmAction === "restore"
              ? "当前内容会另存一份，再恢复最后一次备份。"
              : "保存并上架后生效。关联便签会使用默认搭子，原照片会保留。"}
          </p>
          <div className="modal-actions">
            <button className="button" onClick={closeConfirm}>
              取消
            </button>
            <button
              className="button primary"
              onClick={() => {
                closeConfirm();
                if (confirmAction === "restore") {
                  void restoreCompanionBackup()
                    .then(() => {
                      setDraft(null);
                      setError("");
                    })
                    .catch((e) => setError(e.message));
                } else if (member) {
                  const members = pref.members.filter(
                    (m) => m.id !== member.id,
                  );
                  change({
                    ...pref,
                    members,
                    currentId:
                      pref.currentId === member.id
                        ? members[0]?.id || ""
                        : pref.currentId,
                    displayedIds: pref.displayedIds.filter(
                      (id) => id !== member.id,
                    ),
                    dialogueGroups: pref.dialogueGroups.filter(
                      (group) => !group.memberIds.includes(member.id),
                    ),
                  });
                  setSelected("");
                }
              }}
            >
              {confirmAction === "restore" ? "确认恢复" : "确认移除"}
            </button>
          </div>
        </Modal>
      )}
      {editor && member && (
        <PhotoEditor
          member={member}
          close={closeEditor}
          save={(m) => {
            update(m);
            setEditor(false);
          }}
        />
      )}
    </section>
  );
}

function DialogueGroups({
  members,
  groups,
  onChange,
}: {
  members: Companion[];
  groups: DialogueGroup[];
  onChange: (groups: DialogueGroup[]) => void;
}) {
  function update(group: DialogueGroup) {
    onChange(groups.map((entry) => entry.id === group.id ? group : entry));
  }
  function addGroup() {
    onChange([
      ...groups,
      {
        id: crypto.randomUUID(),
        memberIds: [members[0].id, members[1].id],
        lines: [{ speaker: 0, text: "" }, { speaker: 1, text: "" }],
      },
    ]);
  }
  return (
    <details className="duet-settings">
      <summary>高级陪伴设置 · 双人对话</summary>
      <div className="duet-settings-body">
        <p>开启主动聊天后，空闲时会随机播放。每位搭子至少写一句。</p>
        {groups.map((group, index) => (
          <fieldset className="duet-editor" key={group.id}>
            <legend className="sr-only">对话组 {index + 1}</legend>
            <div className="duet-group-heading">
              <strong aria-hidden="true">对话组 {index + 1}</strong>
              <button
                type="button"
                className="text-button duet-remove"
                onClick={() => onChange(groups.filter((entry) => entry.id !== group.id))}
              >
                移除对话组
              </button>
            </div>
            <div className="duet-pair">
              {([0, 1] as const).map((slot) => (
                <label className="field" key={slot}>
                  {slot === 0 ? "搭子 A" : "搭子 B"}
                  <select
                    value={group.memberIds[slot]}
                    onChange={(e) => {
                      const memberIds: DialogueGroup["memberIds"] = [...group.memberIds];
                      memberIds[slot] = e.target.value;
                      update({ ...group, memberIds });
                    }}
                  >
                    {members.map((m) => (
                      <option key={m.id} value={m.id} disabled={m.id === group.memberIds[1 - slot]}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
            <div className="duet-lines">
              {group.lines.map((line, i) => {
                const updateLine = (next: typeof line) => update({
                  ...group,
                  lines: group.lines.map((turn, j) => i === j ? next : turn),
                });
                return (
                  <div className="duet-turn" key={i}>
                    <div className="duet-turn-heading">
                      <select
                        aria-label={`第 ${i + 1} 句的发言搭子`}
                        value={line.speaker}
                        onChange={(e) => updateLine({ ...line, speaker: e.target.value === "0" ? 0 : 1 })}
                      >
                        {group.memberIds.map((id, slot) => (
                          <option key={id} value={slot}>{members.find((m) => m.id === id)?.name}</option>
                        ))}
                      </select>
                      {group.lines.length > 2 && (
                        <button
                          type="button"
                          className="text-button duet-remove"
                          aria-label={`移除第 ${i + 1} 句`}
                          onClick={() => update({ ...group, lines: group.lines.filter((_, j) => i !== j) })}
                        >
                          移除
                        </button>
                      )}
                    </div>
                    <textarea
                      aria-label={`第 ${i + 1} 句台词`}
                      value={line.text}
                      rows={2}
                      maxLength={120}
                      placeholder="写一句台词"
                      onChange={(e) => updateLine({ ...line, text: e.target.value })}
                    />
                  </div>
                );
              })}
            </div>
            <button
              type="button"
              className="text-button duet-add-line"
              disabled={group.lines.length >= 12}
              onClick={() => update({
                ...group,
                lines: [...group.lines, { speaker: group.lines.at(-1)?.speaker === 0 ? 1 : 0, text: "" }],
              })}
            >
              ＋ 添加一句
            </button>
          </fieldset>
        ))}
        <button
          type="button"
          className="button duet-add-group"
          disabled={members.length < 2 || groups.length >= 24}
          onClick={addGroup}
        >
          ＋ 添加对话组
        </button>
        {members.length < 2 && <p>添加第二位搭子后可以创建对话。</p>}
      </div>
    </details>
  );
}
