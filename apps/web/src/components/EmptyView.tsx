import { Show } from "solid-js";
import { composerProject, setComposerProject, setNewProjectOpen } from "../stores/app";
import { Composer } from "./Composer";

export function EmptyView() {
  return (
    <div class="flex min-h-0 flex-1 flex-col overflow-y-auto scrollbar-thin" data-testid="empty-view">
      <div class="mx-auto flex w-full max-w-[780px] flex-1 flex-col justify-center px-4 pb-14 pt-4 sm:px-6 sm:pb-[130px]">
        <div class="animate-slide-up">
          <h1 class="text-center text-[26px] font-medium leading-tight tracking-[-0.025em] text-[#f5f5f5] sm:text-[31px]">
            <Show when={composerProject()} fallback="What should we build?">
              {(project) => <>What should we build in {project().name}?</>}
            </Show>
          </h1>
          <p class="mt-2.5 text-center text-[13px] text-[#a5a5a5]">
            <Show
              when={composerProject()}
              fallback={
                <button
                  type="button"
                  class="rounded transition hover:text-[#e5e5e5]"
                  onClick={() => setNewProjectOpen(true)}
                >
                  or add a project
                </button>
              }
            >
              or{" "}
              <button
                type="button"
                class="rounded transition hover:text-[#e5e5e5]"
                onClick={() => setComposerProject(null)}
                data-testid="start-without-project"
              >
                start without a project
              </button>
            </Show>
          </p>

          <div class="mx-auto mt-6 w-full max-w-[736px]">
            <Composer variant="home" autoFocus />
          </div>
        </div>
      </div>
    </div>
  );
}
