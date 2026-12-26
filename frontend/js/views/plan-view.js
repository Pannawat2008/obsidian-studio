// Plan Pillar — 5-stage YouTube pipeline, release schedule strip, and modular Hook/Script/Shot/Checklist blocks.

import { createIcon } from "../icons.js";
import { el, estimateRuntime, iconBtn, svgProgressBar, uid } from "../dom.js";

const STAGES = [
  { id: "idea", icon: "idea", tip: "Idea" },
  { id: "script", icon: "script", tip: "Script" },
  { id: "film", icon: "film", tip: "Film" },
  { id: "edit", icon: "edit", tip: "Edit" },
  { id: "publish", icon: "publish", tip: "Publish" },
];

const SHOT_KINDS = ["a-cam", "b-roll", "screen", "gfx"];

export function renderPlanView(container, ctx) {
  const project = ctx.project;
  if (!project) return;

  project.plan ||= { hook: "", script: "", shots: [], checklist: [] };
  project.plan.shots ||= [];
  project.plan.checklist ||= [];

  const stageIdx = STAGES.findIndex((s) => s.id === project.stage);

  // 1. 5-stage Pipeline Bar
  const stageBar = el(
    "div",
    { class: "stage-bar", role: "group", "aria-label": "Pipeline stage" },
    STAGES.map((st, idx) => {
      const cls = ["stage-btn"];
      if (st.id === project.stage) cls.push("active");
      else if (idx < stageIdx) cls.push("done");
      return el(
        "button",
        {
          type: "button",
          class: cls.join(" "),
          title: st.tip,
          "aria-label": st.tip,
          "aria-pressed": st.id === project.stage ? "true" : "false",
          onClick: () => {
            project.stage = st.id;
            ctx.saveAndRender();
          },
        },
        [
          createIcon(st.icon, 15),
          el("span", { class: "q-card-title hide-narrow" }, st.tip),
        ]
      );
    })
  );

  // 2. Compact Schedule & Priority Strip
  const dateInput = el("input", {
    type: "date",
    class: "q-input mono date-compact",
    value: project.target_date || "",
    title: "Target publish date",
    "aria-label": "Target publish date",
    onChange: (e) => {
      project.target_date = e.target.value || null;
      ctx.saveProject();
    },
  });

  const fmtSeg = el(
    "div",
    { class: "q-seg-group", role: "group", "aria-label": "Video format" },
    ["16:9", "9:16"].map((f) =>
      el(
        "button",
        {
          type: "button",
          class: `q-seg-btn${project.format === f ? " active" : ""}`,
          title: f === "16:9" ? "Landscape 16:9" : "Shorts 9:16",
          onClick: () => {
            project.format = f;
            ctx.saveAndRender();
          },
        },
        [createIcon(f === "16:9" ? "aspect169" : "aspect916", 14), f]
      )
    )
  );

  const prioSeg = el(
    "div",
    { class: "q-seg-group", role: "group", "aria-label": "Priority" },
    ["low", "normal", "high"].map((p) =>
      el(
        "button",
        {
          type: "button",
          class: `q-seg-btn${project.priority === p ? " active" : ""}`,
          title: `Priority: ${p}`,
          onClick: () => {
            project.priority = p;
            ctx.saveAndRender();
          },
        },
        p.toUpperCase()
      )
    )
  );

  const strip = el("div", { class: "q-strip" }, [
    el("div", { class: "q-row-flex w-auto" }, [
      createIcon("calendar", 14),
      dateInput,
    ]),
    fmtSeg,
    prioSeg,
  ]);

  // 3. Hook Card
  const hookLenBadge = el("span", { class: "q-badge" }, String((project.plan.hook || "").length));
  const hookArea = el("textarea", {
    class: "q-textarea min-h-110",
    placeholder: "Opening hook (first 15 seconds)...",
    "aria-label": "Opening hook",
    value: project.plan.hook || "",
    onInput: (e) => {
      project.plan.hook = e.target.value;
      hookLenBadge.textContent = String(e.target.value.length);
      ctx.scheduleSave();
    },
  });

  const hookCard = el("section", { class: "q-card" }, [
    el("div", { class: "q-card-head" }, [
      el("div", { class: "q-card-head-left" }, [
        createIcon("idea", 14),
        el("span", { class: "q-card-title" }, "HOOK"),
      ]),
      hookLenBadge,
    ]),
    el("div", { class: "q-card-body" }, hookArea),
  ]);

  // 4. Script Card with word/runtime estimate
  const estInit = estimateRuntime(project.plan.script);
  const scriptBadge = el("span", { class: "q-badge" }, `${estInit.words}W · ${estInit.label}`);
  const scriptArea = el("textarea", {
    class: "q-textarea mono min-h-150",
    placeholder: "[00:00] Scene outline & spoken beats...",
    "aria-label": "Script",
    value: project.plan.script || "",
    onInput: (e) => {
      project.plan.script = e.target.value;
      const r = estimateRuntime(e.target.value);
      scriptBadge.textContent = `${r.words}W · ${r.label}`;
      ctx.scheduleSave();
    },
  });

  const scriptCard = el("section", { class: "q-card" }, [
    el("div", { class: "q-card-head" }, [
      el("div", { class: "q-card-head-left" }, [
        createIcon("script", 14),
        el("span", { class: "q-card-title" }, "SCRIPT"),
      ]),
      el("div", { class: "q-row-flex w-auto flex-wrap" }, [
        scriptBadge,
        el(
          "button",
          {
            type: "button",
            class: "q-btn primary compact",
            title: "Open Teleprompter (T)",
            "aria-label": "Open Teleprompter",
            onClick: () => ctx.openTeleprompter?.(),
          },
          [createIcon("prompter", 13), "PROMPT"]
        ),
      ]),
    ]),
    el("div", { class: "q-card-body" }, scriptArea),
  ]);

  // 5. Shot / B-Roll List Card
  const shotDone = project.plan.shots.filter((s) => s.done).length;
  const shotBadge = el(
    "span",
    { class: `q-badge${shotDone === project.plan.shots.length && shotDone > 0 ? " active" : ""}` },
    `${shotDone}/${project.plan.shots.length}`
  );

  const shotKindSelect = el(
    "select",
    { class: "q-select mono shot-select", "aria-label": "Shot type" },
    SHOT_KINDS.map((k) => el("option", { value: k }, k.toUpperCase()))
  );
  const shotInput = el("input", {
    type: "text",
    class: "q-input",
    placeholder: "Shot / B-roll...",
    "aria-label": "New shot description",
  });
  const addShot = () => {
    const text = shotInput.value.trim();
    if (!text) return;
    project.plan.shots.push({
      id: uid("sh"),
      kind: shotKindSelect.value || "b-roll",
      text,
      done: false,
    });
    shotInput.value = "";
    ctx.saveAndRender();
  };
  shotInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      addShot();
    }
  });

  const shotsList = el(
    "div",
    { class: "q-list-col" },
    project.plan.shots.map((shot) =>
      el("div", { class: `q-item-row${shot.done ? " done" : ""}` }, [
        el(
          "button",
          {
            type: "button",
            class: `q-check-btn${shot.done ? " checked" : ""}`,
            title: shot.done ? "Mark undone" : "Mark shot done",
            "aria-label": shot.done ? "Mark undone" : "Mark shot done",
            onClick: () => {
              shot.done = !shot.done;
              ctx.saveAndRender();
            },
          },
          createIcon("check", 12)
        ),
        el("span", { class: "q-badge" }, shot.kind.toUpperCase()),
        el("span", { class: "truncate flex-1" }, shot.text),
        iconBtn("trash", "Remove shot", () => {
          project.plan.shots = project.plan.shots.filter((x) => x.id !== shot.id);
          ctx.saveAndRender();
        }, { size: 13, danger: true }),
      ])
    )
  );

  const shotCard = el("section", { class: "q-card" }, [
    el("div", { class: "q-card-head" }, [
      el("div", { class: "q-card-head-left" }, [
        createIcon("film", 14),
        el("span", { class: "q-card-title" }, "SHOTS"),
      ]),
      shotBadge,
    ]),
    el("div", { class: "q-card-body" }, [
      el("div", { class: "q-row-flex" }, [
        shotKindSelect,
        shotInput,
        iconBtn("plus", "Add shot", addShot, { bordered: true, size: 14 }),
      ]),
      shotsList,
    ]),
  ]);

  // 6. Pre-Publish Checklist Card
  const clTotal = project.plan.checklist.length;
  const clDone = project.plan.checklist.filter((c) => c.done).length;
  const clPct = clTotal > 0 ? Math.round((clDone / clTotal) * 100) : 0;

  const clInput = el("input", {
    type: "text",
    class: "q-input",
    placeholder: "Checklist item...",
    "aria-label": "New checklist item",
  });
  const addCheck = () => {
    const text = clInput.value.trim();
    if (!text) return;
    project.plan.checklist.push({ id: uid("cl"), text, done: false });
    clInput.value = "";
    ctx.saveAndRender();
  };
  clInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      addCheck();
    }
  });

  const clList = el(
    "div",
    { class: "q-list-col" },
    project.plan.checklist.map((item) =>
      el("div", { class: `q-item-row${item.done ? " done" : ""}` }, [
        el(
          "button",
          {
            type: "button",
            class: `q-check-btn${item.done ? " checked" : ""}`,
            title: item.done ? "Uncheck" : "Check",
            "aria-label": item.done ? "Uncheck" : "Check",
            onClick: () => {
              item.done = !item.done;
              ctx.saveAndRender();
            },
          },
          createIcon("check", 12)
        ),
        el("span", { class: "truncate flex-1" }, item.text),
        iconBtn("trash", "Remove item", () => {
          project.plan.checklist = project.plan.checklist.filter((x) => x.id !== item.id);
          ctx.saveAndRender();
        }, { size: 13, danger: true }),
      ])
    )
  );

  const clBar = svgProgressBar(
    [{ kind: clPct === 100 ? "crit" : "thumb", pct: clPct }],
    true,
    clPct
  );

  const checkCard = el("section", { class: "q-card" }, [
    el("div", { class: "q-card-head" }, [
      el("div", { class: "q-card-head-left" }, [
        createIcon("check", 14),
        el("span", { class: "q-card-title" }, "CHECK"),
      ]),
      el("span", { class: `q-badge${clPct === 100 && clTotal > 0 ? " signal" : ""}` }, `${clDone}/${clTotal}`),
    ]),
    el("div", { class: "q-card-body" }, [
      clBar,
      el("div", { class: "q-row-flex" }, [
        clInput,
        iconBtn("plus", "Add checklist item", addCheck, { bordered: true, size: 14 }),
      ]),
      clList,
    ]),
  ]);

  container.appendChild(stageBar);
  container.appendChild(strip);
  container.appendChild(el("div", { class: "q-grid-2" }, [hookCard, scriptCard]));
  container.appendChild(el("div", { class: "q-grid-2" }, [shotCard, checkCard]));
}
