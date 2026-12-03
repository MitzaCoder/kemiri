/** Actions owned by the live code editor, shown in the phone header instead of its toolbar. */
export type CodeViewAction = {
 label: string;
 run: () => void;
 pressed?: boolean;
 disabled?: boolean;
 shortcut?: string;
};
