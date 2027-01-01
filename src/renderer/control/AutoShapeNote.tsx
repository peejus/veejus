import { createContext, useContext } from 'react'

/** Is the output's picture shape Auto? Then clips ignore their own fit. */
export const AutoShapeContext = createContext(false)

/** Next to a fit setting: says why it has no effect right now. */
export function AutoShapeNote() {
  if (!useContext(AutoShapeContext)) return null
  return (
    <p className="hint" data-testid="auto-shape-note">
      The picture shape is Auto (Setup → Output), so clips are shown whole whatever is chosen here.
    </p>
  )
}
