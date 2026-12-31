/** The name of an event or a property within a sentence, as the project has it. A page translator leaves it alone. */
export const SentName = ({ children }: { children: string }) => (
  <span translate="no" className="font-mono wrap-anywhere">
    {children}
  </span>
)
