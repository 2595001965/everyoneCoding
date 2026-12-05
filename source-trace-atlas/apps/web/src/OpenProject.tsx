import { useEffect, useId, useRef, useState } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import { isProjectImportFile } from '@atlas/contracts';
import type { ProjectBuildSummary } from '@atlas/contracts';
import { importProject, openProjectPath } from './client.js';
import { enumerateUpload, readUpload } from './folder-upload.js';
import type { DirectoryPickerWindow, UploadCandidate, UploadDirectory } from './folder-upload.js';

interface OpenProjectProps {
  fetcher: typeof fetch;
  opened: (build: ProjectBuildSummary) => void;
}

export function OpenProject({ fetcher, opened }: OpenProjectProps) {
  const formId = useId();
  const opener = useRef<HTMLButtonElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const currentImport = useRef<AbortController>(undefined);
  const [showForm, setShowForm] = useState(false);
  const [path, setPath] = useState('');
  const [working, setWorking] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState(false);

  useEffect(() => () => currentImport.current?.abort(), []);

  function closeForm() {
    setShowForm(false);
    opener.current?.focus();
  }

  function reportProgress(status: string) {
    setError(false);
    setMessage(status);
  }

  async function analyze(load: (signal: AbortSignal) => Promise<ProjectBuildSummary | undefined>, status?: string) {
    if (currentImport.current) return;
    const controller = new AbortController();
    currentImport.current = controller;
    setWorking(true);
    if (status) reportProgress(status);
    try {
      const build = await load(controller.signal);
      if (controller.signal.aborted || !build) return;
      opened(build);
      closeForm();
      setMessage(`「${build.projectName}」分析完成。`);
    } catch (cause) {
      if (controller.signal.aborted) return;
      setError(true);
      setMessage(cause instanceof Error && cause.name === 'TimeoutError' ? '项目分析超时，请重试。' :
        cause instanceof Error && cause.name === 'Error' ? cause.message : '无法读取或分析此文件夹，请重试。');
    } finally {
      if (!controller.signal.aborted) {
        currentImport.current = undefined;
        setWorking(false);
      }
    }
  }

  function submitPath(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const directory = path.trim().replace(/^"(.*)"$/, '$1');
    if (!directory) {
      setError(true);
      setMessage('请输入本机文件夹的绝对路径。');
      return;
    }
    void analyze(signal => openProjectPath(fetcher, directory, signal), '正在分析本机文件夹…');
  }

  function chooseUploadFolder() {
    const browser = window as DirectoryPickerWindow;
    const choose = browser.showDirectoryPicker;
    if (typeof choose !== 'function') {
      picker.current?.click();
      return;
    }

    void analyze(async signal => {
      let directory: UploadDirectory;
      try {
        directory = await choose.call(browser, { mode: 'read' });
      } catch (cause) {
        if (cause instanceof DOMException && cause.name === 'AbortError') return;
        throw cause;
      }
      signal.throwIfAborted();
      reportProgress(`正在读取「${directory.name}」…`);
      const files = await readUpload(enumerateUpload(directory, signal), signal);
      reportProgress(`正在分析「${directory.name}」…`);
      return importProject(fetcher, directory.name, files, signal);
    });
  }

  function selectFolder(event: ChangeEvent<HTMLInputElement>) {
    if (currentImport.current) return;
    const files = event.currentTarget.files;
    const folder = files?.[0]?.webkitRelativePath.split('/')[0];
    const selected: UploadCandidate[] = [];
    for (const file of files ?? []) {
      const [root, ...segments] = file.webkitRelativePath.split('/');
      const path = segments.join('/');
      if (root === folder && isProjectImportFile(path)) selected.push({ path, getFile: () => file });
    }
    event.currentTarget.value = '';
    if (!folder) return;

    void analyze(async signal => {
      const files = await readUpload(selected, signal);
      return importProject(fetcher, folder, files, signal);
    }, `正在分析「${folder}」…`);
  }

  return (
    <div className="open-project">
      <input ref={picker} type="file" webkitdirectory="" hidden onChange={event => void selectFolder(event)} />
      <button ref={opener} type="button" className="secondary-button open-project-button" aria-expanded={showForm}
        aria-controls={formId} onClick={() => showForm ? closeForm() : setShowForm(true)}>打开文件夹</button>
      {showForm && (
        <form className="open-project-form" id={formId} onSubmit={submitPath} onKeyDown={event => {
          if (event.key === 'Escape' && !working) closeForm();
        }}>
          <label>本机文件夹路径
            <input value={path} onChange={event => setPath(event.target.value)} placeholder={'C:\\code\\my-project'}
              aria-describedby={`${formId}-hint`} autoFocus autoComplete="off" spellCheck={false} disabled={working} required />
          </label>
          <p className="open-project-hint" id={`${formId}-hint`}>填写运行图谱服务的电脑上的绝对路径。</p>
          <div className="open-project-actions">
            <button type="submit" className="primary-button" disabled={working}>分析文件夹</button>
            <button type="button" className="secondary-button" disabled={working} onClick={chooseUploadFolder}>上传文件夹</button>
          </div>
        </form>
      )}
      <p className="open-project-message" role={error ? 'alert' : 'status'}>{message}</p>
    </div>
  );
}
