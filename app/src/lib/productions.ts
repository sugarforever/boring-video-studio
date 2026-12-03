// Shared shapes for the Production mode (docs/contexts/production/GLOSSARY.md).

/** Where a Production begins. Article and Existing Footage arrive in later tickets. */
export type StartingPoint = "topic";

export type ProductionSummary = {
  id: string;
  title: string;
  /** Missing for a folder opened as a Production without a recorded Starting Point. */
  startingPoint?: StartingPoint;
  /** The Production's folder: all its facts, and the agent's working folder. */
  folder: string;
  /** Missing until the Production is opened again after its index was rebuilt. */
  conversationId?: string;
  createdAt: string;
};
