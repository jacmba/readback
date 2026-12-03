import { ComponentProps, DisplayComponent, FSComponent, Subscribable, Subscription, VNode } from "@microsoft/msfs-sdk";

interface MountWhenProps extends ComponentProps {
  when: Subscribable<boolean>;
  /** Built only while `when` is true */
  render: () => VNode;
}

/** Mounts and destroys its content according to {@link MountWhenProps.when} (a closed form keeps no TextBox around) */
export class MountWhen extends DisplayComponent<MountWhenProps> {
  private readonly slot = FSComponent.createRef<HTMLDivElement>();
  private node: VNode | null = null;
  private subscription?: Subscription;

  public onAfterRender(): void {
    this.subscription = this.props.when.sub((on) => (on ? this.mount() : this.unmount()), true);
  }

  public render(): VNode {
    return <div ref={this.slot} />;
  }

  public destroy(): void {
    this.subscription?.destroy();
    this.unmount();
    super.destroy();
  }

  private mount(): void {
    if (this.node !== null) return;
    const el = this.slot.getOrDefault();
    if (el === null) return;
    this.node = this.props.render();
    FSComponent.render(this.node, el);
  }

  private unmount(): void {
    if (this.node === null) return;
    FSComponent.shallowDestroy(this.node);
    const el = this.slot.getOrDefault();
    if (el !== null) el.innerHTML = "";
    this.node = null;
  }
}
