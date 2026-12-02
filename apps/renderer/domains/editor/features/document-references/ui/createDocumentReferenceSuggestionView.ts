import type { DocumentReferenceUiPort } from '../definitions/documentReferenceUi';
import type { DocumentReferenceCandidate } from '@app/schemas';
import { readDocumentReferenceCandidateFolder } from '../functions/documentReferenceCandidatePresentation';

export function createDocumentReferenceSuggestionView(port: Pick<DocumentReferenceUiPort, 'renderIcon'>) {
  let panel: HTMLElement | null = null;
  let selected = 0;
  let choose: ((candidate: DocumentReferenceCandidate) => void) | null = null;
  let candidates: readonly DocumentReferenceCandidate[] = [];
  let disposeIcons: (() => void)[] = [];
  function clearIcons() { for (const dispose of disposeIcons) dispose(); disposeIcons = []; }
  function syncSelected() {
    panel?.querySelectorAll('[role=option]').forEach((option, index) => {
      option.setAttribute('aria-selected', String(index === selected));
    });
  }
  function update(input: { readonly items: readonly DocumentReferenceCandidate[]; readonly command: (item: DocumentReferenceCandidate) => void; readonly clientRect?: (() => DOMRect | null) | null }) {
    candidates = input.items; choose = input.command; selected = Math.min(selected, Math.max(0, candidates.length - 1));
    panel ??= document.createElement('div'); panel.className = 'document-reference-suggestions'; panel.setAttribute('role', 'listbox'); clearIcons(); panel.replaceChildren();
    candidates.forEach((candidate, index) => {
      const option = document.createElement('button');
      option.type = 'button';
      option.className = 'document-reference-candidate';
      option.setAttribute('role', 'option');
      option.setAttribute('aria-selected', String(index === selected));
      const icon = document.createElement('span');
      icon.className = 'document-reference-candidate-icon';
      icon.setAttribute('aria-hidden', 'true');
      disposeIcons.push(port.renderIcon(candidate.nodeType, icon));
      const title = document.createElement('span');
      title.className = 'document-reference-candidate-title';
      title.textContent = candidate.title;
      option.append(icon, title);
      const folder = readDocumentReferenceCandidateFolder(candidate.path);
      if (folder) {
        const path = document.createElement('span');
        path.className = 'document-reference-candidate-path';
        path.textContent = folder;
        option.append(path);
      }
      option.addEventListener('mouseenter', () => {
        selected = index;
        syncSelected();
      });
      option.addEventListener('mousedown', event => { event.preventDefault(); choose?.(candidate); });
      panel?.append(option);
    });
    if (!panel.isConnected) document.body.append(panel);
    const bounds = input.clientRect?.();
    if (bounds) {
      const margin = 8;
      const panelWidth = panel.offsetWidth || 352;
      const panelHeight = panel.offsetHeight || 240;
      const maxLeft = Math.max(margin, window.innerWidth - panelWidth - margin);
      const left = Math.min(Math.max(margin, bounds.left), maxLeft);
      const fitsBelow = bounds.bottom + 6 + panelHeight <= window.innerHeight - margin;
      const top = fitsBelow
        ? bounds.bottom + 6
        : Math.max(margin, bounds.top - panelHeight - 6);
      panel.style.left = `${left}px`;
      panel.style.top = `${top}px`;
      // 进场动画按实际展开方向：在光标上方时从下沿展开（与斜杠菜单同一套动画）。
      panel.dataset.side = fitsBelow ? 'bottom' : 'top';
    }
  }
  function close() { clearIcons(); panel?.remove(); panel = null; selected = 0; }
  return {
    onStart: update, onUpdate: update, onExit: close,
    onKeyDown({ event }: { readonly event: KeyboardEvent }) {
      if (event.isComposing) return false;
      if (event.key === 'Escape') { close(); return true; }
      if (event.key === 'Enter') { const candidate = candidates[selected]; if (!candidate) return false; choose?.(candidate); return true; }
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { selected = (selected + (event.key === 'ArrowDown' ? 1 : -1) + candidates.length) % Math.max(1, candidates.length); syncSelected(); return true; }
      return false;
    },
  };
}
