import barChartSvg from '../../../assets/icons/bar-chart.svg';
import barChartActiveSvg from '../../../assets/icons/bar-chart-active.svg';
import clipboardSvg from '../../../assets/icons/clipboard.svg';
import openMenuSvg from '../../../assets/icons/open-menu.svg';
import tableSvg from '../../../assets/icons/table.svg';
import chairTopSvg from '../../../assets/icons/chair-top.svg';
import chairBottomSvg from '../../../assets/icons/chair-bottom.svg';
import chairLeftSvg from '../../../assets/icons/chair-left.svg';
import chairRightSvg from '../../../assets/icons/chair-right.svg';
import personLeftSvg from '../../../assets/icons/person-left.svg';
import personRightSvg from '../../../assets/icons/person-right.svg';
import settingsGearSvg from '../../../assets/icons/settings-gear.svg';

import { CreditCard, TicketPercent, ShoppingBag } from 'lucide-react';

const ACTIVE_TINT_STYLE = {
  filter:
    'brightness(0) saturate(100%) invert(18%) sepia(24%) saturate(1352%) hue-rotate(116deg) brightness(95%) contrast(92%)',
};

export function SidebarNavIcon({ name, active = false }) {
  const tintStyle = active ? ACTIVE_TINT_STYLE : undefined;

  switch (name) {
    case 'offers':
      return (
        <TicketPercent
          aria-hidden="true"
          className={`shrink-0 size-[20px] ${active ? 'text-primary' : 'text-surface'}`}
          strokeWidth={1.8}
        />
      );
    case 'subscription':
      return (
        <CreditCard
          aria-hidden="true"
          className={`shrink-0 size-[20px] ${active ? 'text-primary' : 'text-surface'}`}
          strokeWidth={1.8}
        />
      );
    case 'counter':
      return (
        <ShoppingBag
          aria-hidden="true"
          className={`shrink-0 size-[20px] ${active ? 'text-primary' : 'text-surface'}`}
          strokeWidth={1.8}
        />
      );
    case 'overview':
      return (
        <span className="relative shrink-0 size-[20px] overflow-hidden" aria-hidden="true">
          <span className="absolute inset-[12.5%]">
            <span className="absolute inset-[-6%]">
              <img
                alt=""
                src={active ? barChartActiveSvg : barChartSvg}
                className="block max-w-none size-full"
              />
            </span>
          </span>
        </span>
      );

    case 'orders':
      return (
        <span className="relative shrink-0 size-[20px] overflow-hidden" aria-hidden="true">
          <span className="absolute inset-[10.42%_18.75%]">
            <span className="absolute inset-[-4.74%_-6%]">
              <img
                alt=""
                src={clipboardSvg}
                style={tintStyle}
                className="block max-w-none size-full"
              />
            </span>
          </span>
        </span>
      );

    case 'menu':
      return (
        <span className="relative shrink-0 size-[20px] overflow-hidden" aria-hidden="true">
          <span className="absolute inset-[15.18%_10.42%_16.67%_10.42%]">
            <span className="absolute inset-[-5.5%_-4.74%]">
              <img
                alt=""
                src={openMenuSvg}
                style={tintStyle}
                className="block max-w-none size-full"
              />
            </span>
          </span>
        </span>
      );

    case 'tables':
      return (
        <span className="relative shrink-0 size-[20px] overflow-hidden" aria-hidden="true">
          <span className="absolute inset-[31.25%]">
            <span className="absolute inset-[-10%]">
              <img alt="" src={tableSvg} style={tintStyle} className="block max-w-none size-full" />
            </span>
          </span>
          <span className="absolute inset-[10.42%_37.5%_81.25%_37.5%]">
            <span className="absolute inset-[-45%_-15%]">
              <img alt="" src={chairTopSvg} style={tintStyle} className="block max-w-none size-full" />
            </span>
          </span>
          <span className="absolute inset-[81.25%_37.5%_10.42%_37.5%]">
            <span className="absolute inset-[-45%_-15%]">
              <img alt="" src={chairBottomSvg} style={tintStyle} className="block max-w-none size-full" />
            </span>
          </span>
          <span className="absolute inset-[37.5%_81.25%_37.5%_10.42%]">
            <span className="absolute inset-[-15%_-45%]">
              <img alt="" src={chairLeftSvg} style={tintStyle} className="block max-w-none size-full" />
            </span>
          </span>
          <span className="absolute inset-[37.5%_10.42%_37.5%_81.25%]">
            <span className="absolute inset-[-15%_-45%]">
              <img alt="" src={chairRightSvg} style={tintStyle} className="block max-w-none size-full" />
            </span>
          </span>
        </span>
      );

    case 'people':
      return (
        <span className="relative shrink-0 size-[20px] overflow-hidden" aria-hidden="true">
          <span className="absolute inset-[15.83%_54.17%_14.58%_8.33%]">
            <span className="absolute inset-[-5.39%_-10%]">
              <img
                alt=""
                src={personLeftSvg}
                style={tintStyle}
                className="block max-w-none size-full"
              />
            </span>
          </span>
          <span className="absolute inset-[15.83%_8.33%_14.58%_54.17%]">
            <span className="absolute inset-[-5.39%_-10%]">
              <img
                alt=""
                src={personRightSvg}
                style={tintStyle}
                className="block max-w-none size-full"
              />
            </span>
          </span>
        </span>
      );

    case 'analytics':
      return (
        <span className="relative shrink-0 size-[20px] overflow-hidden" aria-hidden="true">
          <span className="absolute inset-[12.5%]">
            <span className="absolute inset-[-5%]">
              <img
                alt=""
                src={active ? barChartActiveSvg : barChartSvg}
                className="block max-w-none size-full"
              />
            </span>
          </span>
        </span>
      );

    case 'settings':
    default:
      return (
        <span className="relative shrink-0 size-[20px] overflow-hidden" aria-hidden="true">
          <span className="absolute inset-[8.33%]">
            <span className="absolute inset-[-4.5%]">
              <img
                alt=""
                src={settingsGearSvg}
                style={tintStyle}
                className="block max-w-none size-full"
              />
            </span>
          </span>
        </span>
      );
  }
}
