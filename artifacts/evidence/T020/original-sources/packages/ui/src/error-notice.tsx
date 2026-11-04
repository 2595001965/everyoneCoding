import type { ReactNode } from 'react';
export function ErrorNotice({ children, next }: { children: ReactNode; next: string }) {
  return <div role="alert" className="error error-notice"><strong>操作未完成</strong><div>{children}</div><p className="error-next">下一步：{next}</p></div>;
}
