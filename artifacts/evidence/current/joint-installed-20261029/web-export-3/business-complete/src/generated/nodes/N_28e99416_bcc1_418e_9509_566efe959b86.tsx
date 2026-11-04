import { useRuntime, value, display, items, act, type NodeProps } from '../../runtime';

export default function N_28e99416_bcc1_418e_9509_566efe959b86({ item, overrides = {}, instancePath = "" }: NodeProps) {
  const ctx = useRuntime();
  return (<span data-ec-node="28e99416-bcc1-418e-9509-566efe959b86"
    data-ec-name={"已创建标题"}
    data-ec-instance={instancePath}
    aria-label={"已创建标题"}
    style={{"display":"flex","flexDirection":"column","gap":8,"alignItems":"flex-start"}}
    hidden={!Boolean(value(ctx, null, overrides, "28e99416-bcc1-418e-9509-566efe959b86", "visible", true, item, null))}>{display(value(ctx, {"stateId":"97e19a33-d838-48a7-bf39-d57d76b9cb35","path":["title"]}, overrides, "28e99416-bcc1-418e-9509-566efe959b86", "text", "", item, null))}</span>);
}
