"use client";

import {createContext, useCallback, useContext, useMemo, type ReactNode} from "react";
import {usePathname, useRouter} from "next/navigation";
import {isWorkspacePath} from "@/lib/workspace";

type WorkspaceNav = {
    view: string;
    /** True for Dashboard and for every plugin page the core frames as a workspace page. */
    isWorkspace: (pathname: string) => boolean;
    go: (href: string, event?: {preventDefault: () => void}) => void;
};

const WorkspaceNavContext = createContext<WorkspaceNav | null>(null);

/**
 * Dashboard and Energy used to animate in place. That path updated the URL
 * without a Next navigation and only toggled data-page, so the energy slot
 * stayed empty: plugin pages are separate routes and are not mounted beside
 * the dashboard. One shared animation cannot cover every plugin page, because
 * those pages do not share one grid. Header links now call router.push.
 * Back and forward follow the router.
 */
export function WorkspaceNavProvider({
    children,
    workspaceHrefs = [],
}: {
    children: ReactNode;
    workspaceHrefs?: readonly string[];
}) {
    const view = usePathname();
    const router = useRouter();
    const go = useCallback((href: string, event?: {preventDefault: () => void}) => {
        event?.preventDefault();
        if (href === view) {
            return;
        }
        router.push(href);
    }, [router, view]);

    const isWorkspace = useCallback(
        (pathname: string) => isWorkspacePath(pathname, workspaceHrefs),
        [workspaceHrefs],
    );
    const value = useMemo(() => ({view, go, isWorkspace}), [view, go, isWorkspace]);

    return (
        <WorkspaceNavContext.Provider value={value}>
            {children}
        </WorkspaceNavContext.Provider>
    );
}

export function useWorkspaceNav(): WorkspaceNav {
    const ctx = useContext(WorkspaceNavContext);
    const pathname = usePathname();
    const router = useRouter();
    if (ctx) {
        return ctx;
    }
    return {
        view: pathname,
        isWorkspace: (path) => isWorkspacePath(path),
        go: (href) => {
            router.push(href);
        },
    };
}
