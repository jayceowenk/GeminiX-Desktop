export type Book = { title: string; steps: string[] };
export const starters: Book[] = [
  {
    title: "Repo Architecture Brief",
    steps: [
      "List the project and read its manifest and entry points.",
      "Create ARCHITECTURE.md with components, data flow and build instructions based on those findings.",
    ],
  },
  {
    title: "Log & Error Triage",
    steps: [
      "Read the supplied log path or pasted error and locate the relevant source.",
      "Explain the root cause and propose a unified patch for the affected file.",
    ],
  },
  {
    title: "Smart Folder Organizer",
    steps: [
      "List files and recommend a grouping plan using existing folders.",
      "Propose each move separately. Never overwrite a file.",
    ],
  },
  {
    title: "Screenshot to Bug Report",
    steps: [
      "Inspect the attached screenshot and transcribe visible errors.",
      "Draft a GitHub issue with observed behavior, environment and reproduction steps.",
    ],
  },
  {
    title: "Daily Work Summary",
    steps: [
      "Run git log -10 --oneline in each selected workspace.",
      "Group changes by project and draft a short status update.",
    ],
  },
];
export async function runBook(
  book: Book,
  step: (prompt: string, index: number) => Promise<string>,
) {
  let context = "";
  for (const [index, prompt] of book.steps.entries()) {
    const result = await step(prompt + "\nPrior findings: " + context, index);
    context += "\n" + result;
  }
  return context;
}
