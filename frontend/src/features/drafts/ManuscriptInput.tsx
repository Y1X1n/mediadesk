import type { ComponentPropsWithRef } from 'react';
export function ManuscriptInput(props: ComponentPropsWithRef<'textarea'>) {
  return <textarea id="script-draft" data-testid="script-editor" aria-label="项目主稿" {...props} />;
}
