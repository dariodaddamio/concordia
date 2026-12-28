// The production icon, as GitHub shows the Concordia app, whatever this build's channel.
import appIconUrl from "../../../../assets/prod/concordia-black-web-apple-touch-180.png";

export function ConcordiaAppIcon(props: { readonly className?: string }) {
  return <img src={appIconUrl} alt="" className={props.className} />;
}
