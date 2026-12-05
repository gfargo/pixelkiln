import { addAssetAndOpen, defaultLoopMode, showSaveError, SKELETON_WORDS, SKELETON_WORDS_FRAMES, syncSkeletonOption } from "./form-kit.ts"
import { S, el, field, fmtCost, numberInput, numberOrNull, postEdit, projectOf, splitTags, ui } from "./core.ts"
import { render, renderDrawer } from "./drawer.ts"
import { EQUIPMENT_SLOTS } from "../../../equipment-slots.ts"

/**
 * A new pose or outfit of `item`, an existing `character`/`objectPro` base
 * or state — the same family, restricted to `item`'s own style. A larger
 * canvas needs both width and height; leaving either blank keeps the
 * parent's.
 */
export function newStateForm(item) {
  const pr = projectOf(item);
  const form = el('form', 'edit');
  form.append(el('h3', null, 'New state of ' + item.assetId));
  const id = el('input'); id.type = 'text'; id.placeholder = 'asset-id'; id.required = true; id.autocomplete = 'off';
  id.pattern = '[^\\/\\\\]+';
  const prompt = el('textarea'); prompt.placeholder = 'What changes, e.g. "the chest lid open".'; prompt.required = true;
  const paletteFromReference = el('input'); paletteFromReference.type = 'checkbox';
  const paletteField = el('label', 'field check'); paletteField.append(paletteFromReference, el('span', null, 'snap colours to the parent'));
  const width = numberInput(null, 'parent’s'), height = numberInput(null, 'parent’s');
  const row1 = el('div', 'row');
  row1.append(field('new asset id', id), field('canvas width', width), field('canvas height', height));
  const promptField = field('what changes', prompt, 'The style still adds its prefix and suffix.');
  form.append(row1, promptField, paletteField);
  // A bare paperdoll base is PixelLab's own: no prompt, and the parent's canvas and colours.
  const paperdoll = item.character && item.character.generator === 'character' ? el('input') : null;
  if (paperdoll) {
    paperdoll.type = 'checkbox';
    const paperdollField = el('label', 'field check');
    paperdollField.append(paperdoll, el('span', null, 'bare paperdoll base: PixelLab draws the parent bare and takes its outfit apart into equipment items'));
    form.append(paperdollField);
    const canvasFields = [width.closest('.field') ?? width, height.closest('.field') ?? height];
    paperdoll.onchange = () => {
      const bare = paperdoll.checked;
      promptField.style.display = bare ? 'none' : '';
      paletteField.style.display = bare ? 'none' : '';
      for (const f of canvasFields) (f as HTMLElement).style.display = bare ? 'none' : '';
      prompt.required = !bare;
    };
  }
  const actions = el('div', 'actions');
  const save = el('button', 'primary', 'Create state'); save.type = 'submit';
  const cancel = el('button', null, 'Cancel'); cancel.type = 'button'; cancel.onclick = () => { ui.editing = null; renderDrawer(); };
  const msg = el('span', 'msg');
  actions.append(save, cancel, msg);
  form.append(actions);
  form.onsubmit = async (e) => {
    e.preventDefault();
    save.disabled = true; msg.className = 'msg'; msg.textContent = 'saving…';
    const state: any = { of: item.assetId };
    const bare = Boolean(paperdoll && paperdoll.checked);
    if (bare) state.paperdoll = true;
    if (!bare && paletteFromReference.checked) state.paletteFromReference = true;
    const w = numberOrNull(width), h = numberOrNull(height);
    if (!bare && w !== null && h !== null) state.canvas = { width: w, height: h };
    const asset: any = { styles: [item.styleId], state };
    if (!bare) asset.prompt = prompt.value;
    try {
      const body: any = { action: 'add-asset', assetId: id.value.trim(), expectedSha256: pr!.manifestSha256, asset };
      if (item.project) body.project = item.project;
      await addAssetAndOpen(body, { project: item.project, styleId: item.styleId }, 'Added to the manifest.');
    } catch (err) {
      showSaveError(msg, save, err);
    }
  };
  setTimeout(() => id.focus(), 0);
  return form;
}

/**
 * A new loop of `item`, an existing `character`/`objectPro` base or state.
 * `objectPro` has no skeleton/template concept, so `template` and `subject`
 * are only offered for a `character`; `startFrame`/`endFrame` and template
 * `outline`/`shading`/`detail` hints need a manifest-relative image the
 * gallery does not offer, so hand-edit the manifest for those.
 */
export function newAnimationForm(item) {
  const pr = projectOf(item);
  const c = item.character;
  const isCharacter = c.generator === 'character';
  const form = el('form', 'edit');
  form.append(el('h3', null, 'New animation of ' + item.assetId));
  const id = el('input'); id.type = 'text'; id.placeholder = 'asset-id'; id.required = true; id.autocomplete = 'off';
  id.pattern = '[^\\/\\\\]+';
  const prompt = el('textarea'); prompt.placeholder = 'What the loop does, e.g. "a slow idle sway".'; prompt.required = true;
  const mode = el('select');
  if (isCharacter) {
    mode.append(
      new Option('skeleton-v3 (a template, posed by the skeleton model; steadiest)', 'skeleton-v3'),
      new Option('skeleton-v3: described in words (3-15 frames; 3 per direction measured)', SKELETON_WORDS),
      new Option('template (a template, redrawn; 1 generation)', 'template'),
    );
  }
  mode.append(new Option('v3 (text-described)', 'v3'), new Option('pro (sequential, high quality)', 'pro'));
  // The base's engine decides whether skeleton-v3 can run: a loop's own record carries the animation mode, so look the engine up on its style.
  const engineId = isCharacter
    ? c.kind === 'animation'
      ? S.snap.styles.find((st) => st.id === item.styleId && st.project === (item.project ?? null))?.characterMode
      : c.mode
    : null;
  if (isCharacter) syncSkeletonOption(mode, engineId);
  mode.value = isCharacter ? defaultLoopMode(engineId) : 'v3';
  const template = el('input'); template.type = 'text'; template.placeholder = 'e.g. walk, breathing-idle';
  const templateHint = {
    'skeleton-v3': 'A PixelLab template posed onto the character by the skeleton model, which moves it instead of redrawing it: steadier identity and colours. 2 to 4 generations and 3 to 5 minutes per direction; beta, Tier 1 plans and up.',
    template: 'A PixelLab template, redrawn frame by frame; 1 generation regardless of frame count.',
  };
  const wordsHint = 'Needs a v3 base. The sentence is written into one 3D motion, 3 to 15 frames; the canvas can grow around the sprite. About 3 generations per direction measured; beta, Tier 1 plans and up.';
  const templateField = field('template id', template, templateHint.template);
  const frames = el('input'); frames.type = 'number'; frames.min = '4'; frames.max = '16'; frames.step = '2'; frames.placeholder = '8';
  const framesField = field('frames', frames);
  const fps = el('input'); fps.type = 'number'; fps.min = '1'; fps.max = '60'; fps.placeholder = '8';
  const directionField = (() => {
    if (c.directions === 1) return null;
    const set = c.directions === 4 ? ['south', 'west', 'east', 'north'] : ['south', 'south-east', 'east', 'north-east', 'north', 'north-west', 'west', 'south-west'];
    const select = el('select');
    for (const d of set) select.append(new Option(d, d));
    return { select, wrap: field('direction', select) };
  })();
  const subject = isCharacter ? el('input') : null;
  if (subject) { subject.type = 'text'; subject.placeholder = 'optional, when the prompt alone would mislead the model'; }
  const row1 = el('div', 'row');
  row1.append(field('new asset id', id), field('mode', mode));
  if (directionField) row1.append(directionField.wrap);
  form.append(row1, field('what it does', prompt, 'The style still adds its prefix and suffix.'));
  if (isCharacter) form.append(templateField);
  const row2 = el('div', 'row'); row2.append(framesField, field('fps', fps));
  form.append(row2);
  const subjectField = subject ? field('subject override', subject) : null;
  if (subjectField) form.append(subjectField);
  const syncMode = () => {
    const isTemplate = isCharacter && (mode.value === 'template' || mode.value === 'skeleton-v3');
    templateField.style.display = isTemplate ? '' : 'none';
    if (isTemplate) templateField.querySelector('small')!.textContent = templateHint[mode.value];
    // A template loop is named by its template; without one the server refuses it.
    template.required = isTemplate;
    // The template says what happens; the text only has to for v3 and pro.
    prompt.required = !isTemplate;
    const words = isCharacter && mode.value === SKELETON_WORDS;
    row2.style.display = isTemplate ? 'none' : '';
    // A sentence loop takes PixelLab's 3 to 15 frames, odd included; v3 and pro take an even 4 to 16.
    frames.min = words ? String(SKELETON_WORDS_FRAMES.min) : '4';
    frames.max = words ? String(SKELETON_WORDS_FRAMES.max) : '16';
    frames.step = words ? '1' : '2';
    if (words) frames.title = wordsHint; else frames.removeAttribute('title');
    // PixelLab's description for a sentence request is unverified, so the manifest refuses a subject there.
    if (subjectField) subjectField.style.display = words ? 'none' : '';
  };
  if (isCharacter) { mode.onchange = syncMode; syncMode(); } else { templateField.style.display = 'none'; }
  const actions = el('div', 'actions');
  const save = el('button', 'primary', 'Create animation'); save.type = 'submit';
  const cancel = el('button', null, 'Cancel'); cancel.type = 'button'; cancel.onclick = () => { ui.editing = null; renderDrawer(); };
  const msg = el('span', 'msg');
  actions.append(save, cancel, msg);
  form.append(actions);
  form.onsubmit = async (e) => {
    e.preventDefault();
    save.disabled = true; msg.className = 'msg'; msg.textContent = 'saving…';
    const animation: any = { of: item.assetId };
    if (directionField) animation.direction = directionField.select.value;
    if (isCharacter && (mode.value === 'template' || mode.value === 'skeleton-v3') && template.value.trim()) {
      animation.template = template.value.trim();
      if (mode.value === 'skeleton-v3') animation.mode = 'skeleton-v3';
    } else {
      // A sentence loop is skeleton-v3 with no template; the form's own value for it is not a manifest mode.
      animation.mode = mode.value === SKELETON_WORDS ? 'skeleton-v3' : mode.value;
      if (frames.value.trim() !== '') animation.frames = Number(frames.value);
      if (fps.value.trim() !== '') animation.fps = Number(fps.value);
    }
    if (subject && subject.value.trim() && mode.value !== SKELETON_WORDS) animation.subject = subject.value.trim();
    const asset = { prompt: prompt.value, styles: [item.styleId], animation };
    try {
      const body: any = { action: 'add-asset', assetId: id.value.trim(), expectedSha256: pr!.manifestSha256, asset };
      if (item.project) body.project = item.project;
      await addAssetAndOpen(body, { project: item.project, styleId: item.styleId }, 'Added to the manifest.');
    } catch (err) {
      showSaveError(msg, save, err);
    }
  };
  setTimeout(() => id.focus(), 0);
  return form;
}

/**
 * An equipment item of `item`, a `character` base or state on PixelLab. With
 * a description PixelLab draws the item (paid, quoted first); left empty it
 * is the item a paperdoll base's take-apart left in that slot (free).
 */
export function newEquipmentForm(item) {
  const pr = projectOf(item);
  const form = el('form', 'edit');
  form.append(el('h3', null, 'New equipment item of ' + item.assetId));
  const id = el('input'); id.type = 'text'; id.placeholder = 'asset-id'; id.required = true; id.autocomplete = 'off';
  id.pattern = '[^\\/\\\\]+';
  const slot = el('select');
  for (const name of EQUIPMENT_SLOTS) slot.append(new Option(name, name));
  slot.value = 'top';
  const prompt = el('textarea'); prompt.placeholder = 'e.g. "a round iron helmet with a nose guard", or empty to take the item already worn';
  const row1 = el('div', 'row');
  row1.append(field('new asset id', id), field('slot', slot));
  form.append(
    row1,
    field(
      'item',
      prompt,
      item.character.paperdoll
        ? 'Empty takes the item this paperdoll base was wearing in that slot, free. A description draws a new one (paid, quoted first). Head, hair and back items can grow the canvas; make them before loops.'
        : 'Describe the item to draw (paid, quoted first). Head, hair and back items can grow the canvas; make them before loops. To take an item the character already wears, add it to a paperdoll base instead.',
    ),
  );
  if (!item.character.paperdoll) prompt.required = true;
  const actions = el('div', 'actions');
  const save = el('button', 'primary', 'Create item'); save.type = 'submit';
  const cancel = el('button', null, 'Cancel'); cancel.type = 'button'; cancel.onclick = () => { ui.editing = null; renderDrawer(); };
  const msg = el('span', 'msg');
  actions.append(save, cancel, msg);
  form.append(actions);
  form.onsubmit = async (e) => {
    e.preventDefault();
    save.disabled = true; msg.className = 'msg'; msg.textContent = 'saving…';
    const asset: any = { styles: [item.styleId], equipment: { of: item.assetId, slot: slot.value } };
    if (prompt.value.trim()) asset.prompt = prompt.value;
    try {
      const body: any = { action: 'add-asset', assetId: id.value.trim(), expectedSha256: pr!.manifestSha256, asset };
      if (item.project) body.project = item.project;
      await addAssetAndOpen(body, { project: item.project, styleId: item.styleId }, 'Added to the manifest.');
    } catch (err) {
      showSaveError(msg, save, err);
    }
  };
  setTimeout(() => id.focus(), 0);
  return form;
}

/** The equipment items a loop can wear: items (not loops) of the same character as `loop`. */
export function equipmentForLoop(loop) {
  const parentKey = loop.character && loop.character.parentKey;
  return S.snap.items.filter((i) =>
    i.project === loop.project && i.styleId === loop.styleId && i.character && i.character.kind === 'equipment' &&
    i.character.equipment && !i.character.equipment.item && i.character.parentKey === parentKey);
}

/**
 * An equipment item put on `loop`: PixelLab draws it onto the loop's motion
 * (paid, quoted first; a rigid item such as a helmet can be free). The item
 * must belong to the same character the loop animates.
 */
export function newLoopEquipmentForm(loop) {
  const pr = projectOf(loop);
  const form = el('form', 'edit');
  form.append(el('h3', null, 'Put an item on ' + loop.assetId));
  const items = equipmentForLoop(loop);
  if (!items.length) {
    form.append(el('p', 'msg', 'No equipment items of this character yet. Add one from the base or state this loop animates first.'));
    const cancel = el('button', null, 'Close'); cancel.type = 'button'; cancel.onclick = () => { ui.editing = null; renderDrawer(); };
    const actions = el('div', 'actions'); actions.append(cancel); form.append(actions);
    return form;
  }
  const id = el('input'); id.type = 'text'; id.placeholder = 'asset-id'; id.required = true; id.autocomplete = 'off';
  id.pattern = '[^\\/\\\\]+';
  const pick = el('select');
  for (const i of items) pick.append(new Option(i.assetId + ' (' + i.character!.equipment!.slot + ')', i.assetId));
  const suggest = () => { if (!id.dataset.touched) id.value = pick.value + '-' + loop.assetId; };
  id.oninput = () => { id.dataset.touched = '1'; };
  pick.onchange = suggest;
  suggest();
  const row1 = el('div', 'row');
  row1.append(field('item', pick), field('new asset id', id));
  form.append(row1, el('small', 'msg', 'Its frames come back as transparent layers that line up with the loop\'s own frames.'));
  const actions = el('div', 'actions');
  const save = el('button', 'primary', 'Put on loop'); save.type = 'submit';
  const cancel = el('button', null, 'Cancel'); cancel.type = 'button'; cancel.onclick = () => { ui.editing = null; renderDrawer(); };
  const msg = el('span', 'msg');
  actions.append(save, cancel, msg);
  form.append(actions);
  form.onsubmit = async (e) => {
    e.preventDefault();
    save.disabled = true; msg.className = 'msg'; msg.textContent = 'saving…';
    const asset = { styles: [loop.styleId], equipment: { of: loop.assetId, item: pick.value } };
    try {
      const body: any = { action: 'add-asset', assetId: id.value.trim(), expectedSha256: pr!.manifestSha256, asset };
      if (loop.project) body.project = loop.project;
      await addAssetAndOpen(body, { project: loop.project, styleId: loop.styleId }, 'Added to the manifest.');
    } catch (err) {
      showSaveError(msg, save, err);
    }
  };
  setTimeout(() => pick.focus(), 0);
  return form;
}

export function editForm(item) {
  const pr = projectOf(item);
  const a = item.asset;
  const styled = !!(a.promptByStyle && Object.hasOwn(a.promptByStyle, item.styleId));
  const form = el('form', 'edit');
  form.append(el('h3', null, 'Edit intent'));
  const scope = el('select');
  scope.append(new Option('Prompt for every style', 'all'), new Option('Prompt only for ' + item.styleId, 'style'));
  scope.value = styled ? 'style' : 'all';
  const prompt = el('textarea');
  prompt.value = styled ? a.promptByStyle[item.styleId] : a.prompt;
  scope.onchange = () => {
    prompt.value = scope.value === 'style' ? (a.promptByStyle?.[item.styleId] ?? a.prompt) : a.prompt;
  };
  const width = numberInput(a.width, 'style default'), height = numberInput(a.height, 'style default'), size = numberInput(a.size, 'style default');
  const category = el('input'); category.type = 'text'; category.value = a.category || '';
  const tags = el('input'); tags.type = 'text'; tags.value = (a.tags || []).join(', '); tags.placeholder = 'comma-separated';
  form.append(field('prompt', prompt, 'The style adds its prefix and suffix; the sent prompt is shown below.'), field('applies to', scope));
  const row = el('div', 'row'); row.append(field('width', width), field('height', height), field('size', size));
  form.append(row);
  const row2 = el('div', 'row');
  row2.append(field('category', category, 'Output subfolder. The existing file stays put; restore or gen writes the new path.'), field('tags', tags));
  form.append(row2);
  const actions = el('div', 'actions');
  const save = el('button', 'primary', 'Save to manifest'); save.type = 'submit';
  const cancel = el('button', null, 'Cancel'); cancel.type = 'button'; cancel.onclick = () => { ui.editing = null; renderDrawer(); };
  const msg = el('span', 'msg');
  actions.append(save, cancel, msg);
  form.append(actions);
  form.onsubmit = async (e) => {
    e.preventDefault();
    const patch: any = {};
    if (scope.value === 'style') {
      if (!styled || prompt.value !== a.promptByStyle[item.styleId]) patch.promptForStyle = { styleId: item.styleId, prompt: prompt.value };
    } else {
      if (prompt.value !== a.prompt) patch.prompt = prompt.value;
      if (styled) patch.promptForStyle = { styleId: item.styleId, prompt: null };
    }
    for (const [key, input] of [['width', width], ['height', height], ['size', size]] as const) {
      const next = numberOrNull(input);
      if (next !== (a[key] ?? null)) patch[key] = next;
    }
    const nextCategory = category.value.trim() || null;
    if (nextCategory !== (a.category || null)) patch.category = nextCategory;
    const nextTags = splitTags(tags.value);
    if (nextTags.join('\u0000') !== (a.tags || []).join('\u0000')) patch.tags = nextTags;
    if (!Object.keys(patch).length) { ui.editing = null; renderDrawer(); return; }
    save.disabled = true; msg.className = 'msg'; msg.textContent = 'saving…';
    try {
      const body: any = { action: 'patch-asset', assetId: item.assetId, expectedSha256: pr!.manifestSha256, patch };
      if (item.project) body.project = item.project;
      S.snap = await postEdit(body);
      const after = S.snap.items.find((i) => i.id === item.id);
      ui.editing = null;
      ui.notice = {
        id: item.id,
        text: after
          ? 'Saved. plan now reports ' + after.state +
            (after.estimatedCost !== null && (after.state === 'stale' || after.state === 'missing')
              ? ', ' + fmtCost(after.costUnit, after.estimatedCost) + ' to generate. Nothing is spent until you run pixelkiln gen.'
              : '.')
          : 'Saved.',
      };
      render();
    } catch (err) {
      showSaveError(msg, save, err);
    }
  };
  setTimeout(() => prompt.focus(), 0);
  return form;
}
