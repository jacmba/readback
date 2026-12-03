import { ComponentProps, DisplayComponent, FSComponent, Subscribable, VNode } from "@microsoft/msfs-sdk";

interface PressableProps extends ComponentProps {
  class: string | Subscribable<string>;
  onPress: () => void;
}

/**
 * A div that runs `onPress` when clicked. FSComponent does not bind event props: `onClick={fn}` on an element ends up
 * as `setAttribute("onClick", fn)` and never runs, so the listener is added to the element after render.
 */
export class Pressable extends DisplayComponent<PressableProps> {
  private readonly ref = FSComponent.createRef<HTMLDivElement>();
  private readonly listener = (): void => this.props.onPress();

  public onAfterRender(node: VNode): void {
    super.onAfterRender(node);
    this.ref.instance.addEventListener("click", this.listener);
  }

  public destroy(): void {
    this.ref.getOrDefault()?.removeEventListener("click", this.listener);
    super.destroy();
  }

  public render(): VNode {
    return (
      <div class={this.props.class} ref={this.ref}>
        {this.props.children}
      </div>
    );
  }
}
