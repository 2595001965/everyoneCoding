import { useRuntime, value, display, items, act, type NodeProps } from '../../runtime';
import N_c9441f45_cc4d_4978_9507_47814eea0eee from './N_c9441f45_cc4d_4978_9507_47814eea0eee';
import N_cc37927c_4338_4a55_8be3_bc3275ed374d from './N_cc37927c_4338_4a55_8be3_bc3275ed374d';
import N_28e99416_bcc1_418e_9509_566efe959b86 from './N_28e99416_bcc1_418e_9509_566efe959b86';
import N_9213d9ca_8e3f_40d2_afb5_6f9834f53566 from './N_9213d9ca_8e3f_40d2_afb5_6f9834f53566';
import N_e33149f6_d56d_466b_8963_2a9a1e91fbdd from './N_e33149f6_d56d_466b_8963_2a9a1e91fbdd';
import N_b9428274_019e_4b60_bd61_46b5cf9a8546 from './N_b9428274_019e_4b60_bd61_46b5cf9a8546';
export default function N_cffb40ae_c4d9_4098_9042_0c0ed0ba6235({ item, overrides = {}, instancePath = "" }: NodeProps) {
  const ctx = useRuntime();
  return (<div data-ec-node="cffb40ae-c4d9-4098-9042-0c0ed0ba6235"
    data-ec-name={"事项工作区"}
    data-ec-instance={instancePath}
    aria-label={"事项工作区"}
    style={{"display":"flex","flexDirection":"column","gap":8,"alignItems":"flex-start"}}
    hidden={!Boolean(value(ctx, null, overrides, "cffb40ae-c4d9-4098-9042-0c0ed0ba6235", "visible", true, item, null))}><N_c9441f45_cc4d_4978_9507_47814eea0eee item={item} overrides={overrides} instancePath={instancePath} />
<N_cc37927c_4338_4a55_8be3_bc3275ed374d item={item} overrides={overrides} instancePath={instancePath} />
<N_28e99416_bcc1_418e_9509_566efe959b86 item={item} overrides={overrides} instancePath={instancePath} />
<N_9213d9ca_8e3f_40d2_afb5_6f9834f53566 item={item} overrides={overrides} instancePath={instancePath} />
<N_e33149f6_d56d_466b_8963_2a9a1e91fbdd item={item} overrides={overrides} instancePath={instancePath} />
<N_b9428274_019e_4b60_bd61_46b5cf9a8546 item={item} overrides={overrides} instancePath={instancePath} /></div>);
}
